#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

root=${PIWEB_ROOT:-/opt/piweb}
runtime=$root/runtime
releases=$root/releases
instances=$root/instances
current=$root/current
account=${PIWEB_USER:-piweb}
unit_template=piweb@.service
unit_dir=/etc/systemd/system
unit_file=$unit_dir/$unit_template
default_host=127.0.0.1
default_port=5599
node_version=v22.22.0
source_dir=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")

deploy_files=(nginx.conf start-managed.sh)
deploy_paths=()
for file in "${deploy_files[@]}"; do deploy_paths+=("$source_dir/deploy/$file"); done
release_dirs=(core features public routes shared vendor)
required_files=(package.json package-lock.json server.mjs cli.mjs piweb.config.example.json vendor/node-signet-1.0.0.tgz)

fail() { printf 'PiWeb: %s\n' "$*" >&2; exit 1; }

check_package() {
  local file dir
  for dir in "${release_dirs[@]}"; do
    [[ -d $source_dir/$dir ]] || fail "Incomplete release: $dir/ is missing."
  done
  for file in "${required_files[@]}"; do
    [[ -f $source_dir/$file ]] || fail "Incomplete release: $file is missing."
  done
  for file in "${deploy_paths[@]}"; do
    [[ -f $file ]] || fail "Incomplete release: ${file#"$source_dir/"} is missing."
  done
}

usage() {
  cat <<'USAGE'
Usage:
  sudo bash deploy.sh [--check-package]
  sudo bash deploy.sh instance create <name> [--port 5600] [--host 127.0.0.1] [--user account] [--no-start]
  sudo bash deploy.sh instance pin <name> <release-id|current>
  sudo bash deploy.sh instance list
USAGE
}

if [[ ${1:-} == --check-package && $# == 1 ]]; then
  check_package
  exit 0
fi
if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  usage
  exit 0
fi

valid_instance_name() {
  [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]
}

valid_port() {
  [[ $1 =~ ^[1-9][0-9]{0,4}$ ]] && (( $1 >= 1 && $1 <= 65535 ))
}

require_linux_root() {
  [[ $EUID == 0 ]] || fail 'Run with sudo.'
  [[ $(uname -s) == Linux && -d /run/systemd/system ]] || fail 'Linux with systemd is required.'
  export PATH="${PATH:+$PATH:}/usr/local/sbin:/usr/sbin:/sbin"
  local cmd
  for cmd in curl rsync ss runuser useradd getent flock sha256sum tar xz systemctl journalctl nologin; do
    command -v "$cmd" >/dev/null || fail "Missing system command: $cmd"
  done
  systemctl show -p Version --value >/dev/null || fail 'Could not reach systemd.'
}

ensure_account() {
  local user=$1 home_dir=$2
  if ! getent passwd "$user" >/dev/null; then
    useradd --system --user-group --home-dir "$home_dir" --no-create-home --shell "$(command -v nologin)" "$user"
  fi
  [[ $(id -u "$user") != 0 ]] || fail "Refusing to run PiWeb as root ($user)."
}

read_instance_endpoint() {
  local node_exec=$1 cfg=$2
  "$node_exec" - "$cfg" "$default_host" "$default_port" <<'NODE'
const fs = require('node:fs');
const [, , file, defHost, defPort] = process.argv;
let data = {};
try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
const host = typeof data.host === 'string' && data.host.trim() ? data.host.trim() : defHost;
const port = Number.isSafeInteger(data.port) ? data.port : Number(defPort);
process.stdout.write(`${host}\t${port}\n`);
NODE
}

wait_instance_healthy() {
  local name=$1 host=$2 port=$3 headers_file=$4
  local attempt unit="piweb@${name}.service" origin="http://${host}:${port}"
  for ((attempt = 0; attempt < 30; attempt++)); do
    if systemctl is-active --quiet "$unit" \
      && curl --noproxy '*' -fsS --max-time 2 "$origin/setup.html" -o /dev/null 2>/dev/null \
      && curl --noproxy '*' -sS --max-time 2 -D "$headers_file" -o /dev/null "$origin/api/site/access" 2>/dev/null \
      && grep -qE '^HTTP/[^ ]+ 401 ' "$headers_file" \
      && grep -qiE '^x-pi-site-entry: login[[:space:]]*$' "$headers_file"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

init_instance_dirs() {
  local inst_dir=$1 owner=$2 grp=$3 host=$4 port=$5
  local data_dir=$inst_dir/data home_dir=$inst_dir/home cfg=$inst_dir/piweb.config.json dir
  install -d -m 0755 "$instances"
  install -d -m 0700 -o "$owner" -g "$grp" "$inst_dir" "$home_dir" "$data_dir"
  for dir in config sessions workspace agent .cache .tmp; do
    if [[ ! -e $data_dir/$dir && ! -L $data_dir/$dir ]]; then
      install -d -m 0700 -o "$owner" -g "$grp" "$data_dir/$dir"
    fi
    [[ ! -L $data_dir/$dir && -d $data_dir/$dir ]] || fail "Invalid data directory: $data_dir/$dir"
    runuser -u "$owner" -- test -w "$data_dir/$dir" || fail "Not writable by $owner: $data_dir/$dir"
  done
  install -d -m 0700 -o "$owner" -g "$grp" "$data_dir/agent/skills" "$data_dir/agent/extensions"
  if [[ ! -e $cfg ]]; then
    runuser -u "$owner" -- bash -c 'umask 077; printf "{\n  \"host\": \"%s\",\n  \"port\": %s,\n  \"workspaceDir\": \"./workspace\"\n}\n" "$1" "$2" >"$3"' _ "$host" "$port" "$cfg"
  fi
}

is_pinned_instance() {
  [[ -f "$unit_dir/piweb@${1}.service.d/release.conf" ]]
}

# --- Subcommand: instance ---
if [[ ${1:-} == instance ]]; then
  shift
  sub=${1:-}
  shift || true
  case $sub in
    create)
      require_linux_root
      name=${1:-}
      shift || true
      valid_instance_name "$name" || fail "Invalid instance name: ${name:-<empty>}"
      inst_host=$default_host
      inst_port=$default_port
      inst_user=$account
      auto_start=1
      while (($#)); do
        case $1 in
          --host) inst_host=${2:-}; shift 2 ;;
          --port) inst_port=${2:-}; shift 2 ;;
          --user) inst_user=${2:-}; shift 2 ;;
          --no-start) auto_start=0; shift ;;
          *) fail "Unknown option: $1" ;;
        esac
      done
      [[ -n $inst_host ]] || fail 'Invalid --host value.'
      valid_port "$inst_port" || fail "Invalid --port value: $inst_port"
      [[ -f $unit_file && -L $current && -x $current/node ]] || fail 'Deploy PiWeb first before creating additional instances.'
      inst_dir=$instances/$name
      [[ ! -e $inst_dir && ! -L $inst_dir ]] || fail "Instance already exists: $inst_dir"
      if ((auto_start)) && [[ -n $(ss -H -ltn "sport = :$inst_port") ]]; then
        fail "TCP port $inst_port is already in use."
      fi
      ensure_account "$inst_user" "$inst_dir/home"
      inst_group=$(id -gn "$inst_user")
      init_instance_dirs "$inst_dir" "$inst_user" "$inst_group" "$inst_host" "$inst_port"
      if [[ $inst_user != "$account" ]]; then
        dropin_dir=$unit_dir/piweb@${name}.service.d
        install -d -m 0755 "$dropin_dir"
        cat >"$dropin_dir/user.conf" <<DROPIN
# Managed by PiWeb deploy.sh
[Service]
User=$inst_user
Group=$inst_group
DROPIN
        chmod 0644 "$dropin_dir/user.conf"
        systemctl daemon-reload
      fi
      if ((auto_start)); then
        systemctl enable --now "piweb@${name}.service"
        hdr=$(mktemp)
        trap 'rm -f -- "$hdr"' EXIT
        if ! wait_instance_healthy "$name" "$inst_host" "$inst_port" "$hdr"; then
          journalctl -u "piweb@${name}.service" -n 30 --no-pager >&2 || true
          fail "Instance $name did not pass its local HTTP health check."
        fi
      fi
      printf 'PiWeb instance "%s" ready at http://%s:%s (%s)\n' "$name" "$inst_host" "$inst_port" "$inst_dir"
      exit 0
      ;;
    pin)
      require_linux_root
      name=${1:-}
      target=${2:-}
      valid_instance_name "$name" || fail "Invalid instance name: ${name:-<empty>}"
      [[ -n $target ]] || fail 'Usage: sudo bash deploy.sh instance pin <name> <release-id|current>'
      inst_dir=$instances/$name
      [[ -d $inst_dir && ! -L $inst_dir ]] || fail "Instance not found: $inst_dir"
      dropin_dir=$unit_dir/piweb@${name}.service.d
      dropin=$dropin_dir/release.conf
      if [[ $target == current ]]; then
        rm -f -- "$dropin"
        rmdir "$dropin_dir" 2>/dev/null || true
      else
        [[ $target =~ ^[A-Za-z0-9._-]+$ && -f $releases/$target/server.mjs && -x $releases/$target/node ]] \
          || fail "Release not found: $releases/$target"
        install -d -m 0755 "$dropin_dir"
        cat >"$dropin" <<DROPIN
# Managed by PiWeb deploy.sh
[Service]
ExecStart=
ExecStart=/usr/bin/bash $releases/$target/deploy/start-managed.sh $releases/$target/node $releases/$target/server.mjs --instance $inst_dir
DROPIN
        chmod 0644 "$dropin"
      fi
      systemctl daemon-reload
      unit="piweb@${name}.service"
      if systemctl is-active --quiet "$unit"; then
        systemctl restart "$unit"
        node_exec=$([[ $target == current ]] && printf '%s/node' "$current" || printf '%s/%s/node' "$releases" "$target")
        IFS=$'\t' read -r inst_host inst_port < <(read_instance_endpoint "$node_exec" "$inst_dir/piweb.config.json")
        hdr=$(mktemp)
        trap 'rm -f -- "$hdr"' EXIT
        wait_instance_healthy "$name" "$inst_host" "$inst_port" "$hdr" \
          || fail "Instance $name failed health check after pinning to $target."
      fi
      printf 'PiWeb instance "%s" now tracks %s\n' "$name" "$target"
      exit 0
      ;;
    list)
      if [[ ! -d $instances ]]; then
        printf 'No instances under %s\n' "$instances"
        exit 0
      fi
      for dir in "$instances"/*; do
        [[ -d $dir ]] || continue
        name=${dir##*/}
        pin=current
        if is_pinned_instance "$name"; then
          pin=$(grep -oE 'releases/[^/]+' "$unit_dir/piweb@${name}.service.d/release.conf" | head -n1 || printf 'pinned')
        fi
        state=unknown
        if command -v systemctl >/dev/null 2>&1; then
          state=$(systemctl is-active "piweb@${name}.service" 2>/dev/null || true)
        fi
        addr='?'
        if [[ -x $current/node ]]; then
          IFS=$'\t' read -r h p < <(read_instance_endpoint "$current/node" "$dir/piweb.config.json")
          addr="$h:$p"
        fi
        printf '%s\t%s\t%s\t%s\n' "$name" "$addr" "$pin" "$state"
      done
      exit 0
      ;;
    *)
      usage >&2
      exit 1
      ;;
  esac
fi

(($# == 0)) || fail 'Usage: sudo bash deploy.sh [--check-package | instance ...]'
require_linux_root
check_package

exec 9>/run/piweb-deploy.lock
flock -n 9 || fail 'Another PiWeb deployment is in progress.'

fragment=$(systemctl show -p FragmentPath --value "piweb@default.service" 2>/dev/null || true)
if [[ -n $fragment ]]; then
  [[ $fragment == "$unit_file" && ! -L $fragment && -f $fragment ]] && grep -qx '# Managed by PiWeb deploy.sh' "$fragment" \
    || fail "An unmanaged $unit_template already exists."
fi

for dir in "$root" "$runtime" "$releases" "$root/deploy"; do
  if [[ -e $dir || -L $dir ]]; then
    [[ ! -L $dir && -d $dir && $(stat -c '%u' "$dir") == 0 \
      && -z $(find "$dir" -maxdepth 0 -perm /022 -print) ]] || fail "Unsafe installation directory: $dir"
  fi
done

old_target=
if [[ -e $current || -L $current ]]; then
  [[ -L $current && -n $fragment ]] || fail "Invalid release selector: $current"
  old_target=$(readlink -- "$current")
  [[ $old_target =~ ^releases/release\.[A-Za-z0-9._-]+$ && ! -L $root/$old_target && -f $root/$old_target/server.mjs ]] \
    || fail "Invalid current release: $current"
fi

# Discover active unpinned instances to restart across the release switch.
active_instances=()
if [[ -d $instances ]]; then
  for dir in "$instances"/*; do
    [[ -d $dir && ! -L $dir ]] || continue
    name=${dir##*/}
    valid_instance_name "$name" || continue
    if is_pinned_instance "$name"; then continue; fi
    if systemctl is-active --quiet "piweb@${name}.service"; then
      active_instances+=("$name")
    fi
  done
fi
first_install=0
if [[ -z $old_target && ! -d $instances/default ]]; then
  first_install=1
  if [[ -n $(ss -H -ltn "sport = :$default_port") ]]; then
    fail "TCP port $default_port is already in use."
  fi
fi

stage=$(mktemp -d /opt/.piweb-deploy.XXXXXXXX)
release= transaction=0 committed=0 started=0 enable_default_attempted=0 was_default_enabled=0 unit_touched=0 selector_touched=0
link_paths=() link_targets=() link_backups=()
selector_tmp= unit_tmp=
chmod 0755 "$stage"

as_piweb() { runuser -u "$account" -- "$@" 3>&-; }
switch_current() {
  rm -f -- "$selector_tmp" && ln -sT -- "$1" "$selector_tmp" && mv -Tf -- "$selector_tmp" "$current"
}
install_unit() {
  install -m 0644 "$1" "$unit_tmp" && mv -Tf -- "$unit_tmp" "$unit_file"
}

rollback() {
  local i path target backup name host port ok=0 boot_ok=0
  if ((started)); then
    for name in "${restart_targets[@]}"; do
      systemctl stop "piweb@${name}.service" || ok=1
    done
  fi
  if ((enable_default_attempted && !was_default_enabled)); then
    systemctl disable "piweb@default.service" || boot_ok=1
  fi
  if ((selector_touched)); then
    if [[ -n $old_target ]]; then switch_current "$old_target" || ok=1
    else rm -f -- "$current" || ok=1; fi
  fi
  for ((i = ${#link_paths[@]}-1; i >= 0; i--)); do
    path=${link_paths[i]} target=${link_targets[i]} backup=${link_backups[i]}
    if [[ -L $path && $(readlink -- "$path") == "$target" ]]; then
      rm -- "$path" || ok=1
    fi
    if [[ -e $backup || -L $backup ]]; then
      mv -T -- "$backup" "$path" || ok=1
    fi
  done
  if ((unit_touched)); then
    if [[ -n $fragment ]]; then install_unit "$stage/previous.service" || ok=1
    else rm -f -- "$unit_file" || ok=1; fi
    systemctl daemon-reload || ok=1
  fi
  ((ok == 0)) || return 1
  if ((${#active_instances[@]})); then
    for name in "${active_instances[@]}"; do
      systemctl reset-failed "piweb@${name}.service" || true
      systemctl start "piweb@${name}.service" || return 1
      IFS=$'\t' read -r host port < <(read_instance_endpoint "$current/node" "$instances/$name/piweb.config.json")
      wait_instance_healthy "$name" "$host" "$port" "$stage/health-${name}.headers" || return 1
    done
  fi
  ((boot_ok == 0)) || return 1
  if [[ -n $fragment ]]; then printf 'PiWeb: previous release restored.\n' >&2; fi
}

finish() {
  local status=$?
  trap - EXIT
  trap '' HUP INT TERM
  if ((!committed)); then
    if ((transaction)) && ! rollback; then
      printf 'PiWeb: rollback failed; retained deployment files in %s and %s.\n' "$stage" "$release" >&2
      exit 1
    fi
    if [[ -n $release ]]; then rm -rf -- "$release"; fi
  fi
  if [[ -n $selector_tmp ]]; then rm -f -- "$selector_tmp"; fi
  if [[ -n $unit_tmp ]]; then rm -f -- "$unit_tmp"; fi
  rm -rf -- "$stage"
  exit "$status"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

node_bin=/usr/bin
node_ok() {
  [[ -x $1/node && -x $1/npm ]] && "$1/node" -e '
    const [major, minor] = process.versions.node.split(".").map(Number);
    process.exit(Number(!(major > 22 || (major === 22 && minor >= 19))));
  '
}
if ! node_ok "$node_bin"; then
  case $(uname -m) in
    x86_64) arch=x64 ;;
    aarch64) arch=arm64 ;;
    *) fail 'Install Node.js >=22.19 with npm at /usr/bin for this architecture.' ;;
  esac
  archive=node-$node_version-linux-$arch.tar.xz
  node_dir=$runtime/node-$node_version-linux-$arch
  node_bin=$node_dir/bin
  if ! node_ok "$node_bin"; then
    url=https://nodejs.org/dist/$node_version
    fetch() { curl --proto '=https' --tlsv1.2 --fail --silent --show-error --retry 2 "$@"; }
    fetch -o "$stage/SHASUMS256.txt" "$url/SHASUMS256.txt"
    fetch -o "$stage/$archive" "$url/$archive"
    (cd "$stage"; awk -v file="$archive" '$2 == file {print}' SHASUMS256.txt | sha256sum --check --strict)
    install -d -m 0755 "$root" "$runtime"
    mkdir "$stage/node"
    tar -xJf "$stage/$archive" -C "$stage/node" --strip-components=1 --no-same-owner --no-same-permissions
    node_ok "$stage/node/bin" || fail 'Downloaded Node.js is incompatible with this system.'
    [[ ! -e $node_dir && ! -L $node_dir ]] || fail "Could not use existing runtime: $node_dir"
    mv -T -- "$stage/node" "$node_dir"
  fi
fi

ensure_account "$account" "$instances/default/home"
group=$(id -gn "$account")

trusted_path() {
  local safe
  [[ ! -L $1 && ( -d $1 || -f $1 ) ]] || return 1
  safe=$(find "$1" -maxdepth 0 -uid 0 ! -perm /022 -printf yes) || return 1
  [[ $safe == yes ]]
}
trusted_tree() {
  local unsafe
  [[ -d $1 && ! -L $1 ]] || return 1
  unsafe=$(find "$1" \( ! -uid 0 -o \( ! -type l -a -perm /022 \) -o ! \( -type d -o -type f -o -type l \) \) -print -quit) || return 1
  [[ -z $unsafe ]]
}
node_digest=$(sha256sum <"$node_bin/node")
node_digest=${node_digest%% *}
same_runtime() {
  local receipt=$1/.dependency-runtime
  [[ -L $1/node && $1/node -ef $node_bin/node ]] || return 1
  [[ -f $receipt ]] && trusted_path "$receipt" && [[ $(<"$receipt") == "$node_digest" ]]
}
same_package_inputs() {
  "$node_bin/node" - "$@" <<'NODE'
const { existsSync, readFileSync } = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const { join } = require('node:path');
const [, , previous, source] = process.argv;
function inputs(dir) {
  const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  const manifest = read('package.json');
  delete manifest.version;
  const lock = read('package-lock.json');
  delete lock.version;
  delete lock.packages[''].version;
  return [manifest, lock];
}
try {
  const installed = inputs(previous);
  const complete = Object.keys(installed[0].dependencies ?? {}).every(name =>
    existsSync(join(previous, 'node_modules', name, 'package.json')));
  process.exitCode = Number(!complete || !isDeepStrictEqual(installed, inputs(source)));
} catch { process.exitCode = 1; }
NODE
}

previous=
if [[ -n $old_target ]] && trusted_path "$root/$old_target" && same_runtime "$root/$old_target"; then
  previous=$root/$old_target
fi

build=$stage/build
install -d -m 0755 -o "$account" -g "$group" "$build"
signet_archive=node-signet-1.0.0.tgz
npm_tree=$build/node_modules
if [[ -n $previous ]] && trusted_path "$previous/package.json" && trusted_path "$previous/package-lock.json" \
    && trusted_path "$previous/vendor" && trusted_path "$previous/vendor/$signet_archive" \
    && cmp -s "$previous/vendor/$signet_archive" "$source_dir/vendor/$signet_archive" \
    && trusted_tree "$previous/node_modules" && same_package_inputs "$previous" "$source_dir"; then
  npm_tree=$previous/node_modules
  printf 'PiWeb: reusing unchanged npm dependencies.\n'
else
  install -d -m 0755 "$build/vendor"
  install -m 0644 "$source_dir/"{package.json,package-lock.json} "$build/"
  install -m 0644 "$source_dir/vendor/$signet_archive" "$build/vendor/"
  (cd "$build"; as_piweb env HOME="$build" PATH="$node_bin:/usr/bin:/bin" "$node_bin/npm" ci --omit=dev --no-audit --no-fund)
fi

pkg_version=$("$node_bin/node" -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).version || "0.0.0")' "$source_dir/package.json")
[[ $pkg_version =~ ^[A-Za-z0-9._-]+$ ]] || pkg_version=0.0.0

install -d -m 0755 "$root" "$releases" "$root/deploy" "$instances"
release=$(mktemp -d "$releases/release.${pkg_version}.XXXXXXXX")
release_id=${release##*/}
selector_tmp=$root/.current-$release_id

for dir in "${release_dirs[@]}"; do
  mkdir "$release/$dir"
  rsync -rt --chmod=D755,F644 "$source_dir/$dir/" "$release/$dir/"
done
install -m 0644 "$source_dir/"{package.json,package-lock.json,server.mjs,piweb.config.example.json} "$release/"
install -m 0755 "$source_dir/cli.mjs" "$release/"
install -d -m 0755 "$release/deploy"
install -m 0644 "${deploy_paths[@]}" "$release/deploy/"
install -m 0755 "$source_dir/deploy.sh" "$release/deploy.sh"
ln -sT -- "$node_bin/node" "$release/node"
printf '%s\n' "$node_digest" >"$release/.dependency-runtime"
if [[ -f $source_dir/README.md ]]; then install -m 0644 "$source_dir/README.md" "$release/"; fi
mkdir "$release/node_modules"
rsync -rlt --safe-links "$npm_tree/" "$release/node_modules/"
chmod 0755 "$release"

if ((first_install)); then
  init_instance_dirs "$instances/default" "$account" "$group" "$default_host" "$default_port"
fi

cat >"$stage/$unit_template" <<UNIT
# Managed by PiWeb deploy.sh
[Unit]
Description=PiWeb (%i)
After=network.target

[Service]
Type=simple
User=$account
Group=$group
WorkingDirectory=$instances/%i
Environment=HOME=$instances/%i/home
Environment=PATH=$node_bin:/usr/bin:/bin
Environment=SIGNET_COOKIE_SECURE=1
Delegate=memory
OOMPolicy=stop
ExecStart=/usr/bin/bash $current/deploy/start-managed.sh $current/node $current/server.mjs --instance $instances/%i
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
UMask=0077

[Install]
WantedBy=multi-user.target
UNIT

if [[ -n $fragment ]]; then
  cp -- "$fragment" "$stage/previous.service"
fi
if systemctl is-enabled --quiet "piweb@default.service"; then
  was_default_enabled=1
fi
unit_tmp=$(mktemp "$unit_file.new.XXXXXXXX")

link_entry() {
  local path=$1 target=$2 backup
  if [[ -L $path && $(readlink -- "$path") == "$target" ]]; then return; fi
  backup=${path%/*}/.piweb-legacy-$release_id-${path##*/}
  [[ ! -e $backup && ! -L $backup ]] || fail "Legacy backup already exists: $backup"
  link_paths+=("$path") link_targets+=("$target") link_backups+=("$backup")
  if [[ -e $path || -L $path ]]; then
    mv -T -- "$path" "$backup"
  fi
  ln -sT -- "$target" "$path"
}

restart_targets=()
if ((${#active_instances[@]})); then
  restart_targets=("${active_instances[@]}")
elif ((first_install)); then
  restart_targets=(default)
fi

transaction=1
for name in "${active_instances[@]}"; do
  systemctl stop "piweb@${name}.service"
done
link_entry "$root/deploy.sh" "$current/deploy.sh"
link_entry "$root/deploy/nginx.conf" "$current/deploy/nginx.conf"
selector_touched=1
switch_current "releases/$release_id"
unit_touched=1
install_unit "$stage/$unit_template"
systemctl daemon-reload

started=1
for name in "${restart_targets[@]}"; do
  if ! systemctl start "piweb@${name}.service"; then
    journalctl -u "piweb@${name}.service" -n 30 --no-pager >&2 || true
    fail "Instance $name failed to start on the new release."
  fi
  IFS=$'\t' read -r inst_host inst_port < <(read_instance_endpoint "$current/node" "$instances/$name/piweb.config.json")
  if ! wait_instance_healthy "$name" "$inst_host" "$inst_port" "$stage/health-${name}.headers"; then
    journalctl -u "piweb@${name}.service" -n 30 --no-pager >&2 || true
    fail "Instance $name did not pass its local HTTP check on the new release."
  fi
done

if ((first_install)); then
  enable_default_attempted=1
  systemctl enable "piweb@default.service"
fi
committed=1

printf '\nPiWeb %s deployed at %s (%s)\n' "$pkg_version" "$root" "$release_id"
printf 'Nginx HTTPS template: %s/deploy/nginx.conf\n' "$root"
printf 'Create another instance: sudo bash %s/deploy.sh instance create work --port 5600\n' "$root"
if ((first_install)); then
  printf 'Default instance: http://%s:%s\n' "$default_host" "$default_port"
  printf 'First-run setup code: sudo journalctl -u piweb@default.service -o cat\n'
fi
