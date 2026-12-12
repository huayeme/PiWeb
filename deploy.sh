#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

source_dir=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")
default_host=127.0.0.1
default_port=5599
node_version=v22.22.0

deploy_files=(nginx.conf start-managed.sh)
deploy_paths=()
for file in "${deploy_files[@]}"; do deploy_paths+=("$source_dir/deploy/$file"); done
release_dirs=(core features public routes shared vendor)
required_files=(package.json package-lock.json server.mjs start.mjs start.cmd start.sh piweb.config.example.json vendor/node-signet-1.0.0.tgz)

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
  bash deploy.sh [--root <dir>]
  bash deploy.sh --check-package

Deploys or upgrades PiWeb as a green, self-contained installation owned by the
current user (no sudo, no dedicated piweb account, no /opt/piweb hardcoding),
managed via systemd --user.
USAGE
}

root_arg=
while (($#)); do
  case $1 in
    --check-package)
      (($# == 1)) || fail 'Usage: bash deploy.sh --check-package'
      check_package
      exit 0
      ;;
    --root)
      (($# >= 2)) || fail 'Missing value for --root.'
      root_arg=$2
      shift 2
      ;;
    --root=*)
      root_arg=${1#--root=}
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 1
      ;;
  esac
done

[[ $EUID != 0 ]] || fail 'Run as a normal user (do not use sudo or root).'
[[ $(uname -s) == Linux && -d /run/systemd/system ]] || fail 'Linux with systemd is required.'
check_package

for cmd in curl rsync ss flock sha256sum tar xz systemctl journalctl; do
  command -v "$cmd" >/dev/null || fail "Missing system command: $cmd"
done
systemctl --user show -p Version --value >/dev/null || fail 'Could not reach user systemd (systemctl --user).'

if [[ -n $root_arg ]]; then
  root=$root_arg
elif [[ -n ${PIWEB_ROOT:-} ]]; then
  root=$PIWEB_ROOT
else
  parent_dir=$(dirname -- "$source_dir")
  if [[ $(basename -- "$parent_dir") == releases ]]; then
    root=$(dirname -- "$parent_dir")
  elif [[ $(basename -- "$source_dir") == current ]]; then
    root=$parent_dir
  else
    root=$source_dir
  fi
fi
mkdir -p -- "$root"
root=$(readlink -f -- "$root")

runtime=$root/runtime
releases=$root/releases
current=$root/current
current_json=$root/current.json
data_dir=$root/data
config_file=$root/piweb.config.json
my_uid=$(id -u)

unit_hash=$(printf '%s' "$root" | sha256sum)
unit_hash=${unit_hash%% *}
unit_hash=${unit_hash:0:8}
unit_name=piweb-${unit_hash}.service
unit_dir=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
unit_file=$unit_dir/$unit_name

exec 9>"$root/.deploy.lock"
flock -n 9 || fail 'Another PiWeb deployment is in progress for this directory.'

fragment=$(systemctl --user show -p FragmentPath --value "$unit_name" 2>/dev/null || true)
if [[ -n $fragment ]]; then
  [[ $fragment == "$unit_file" && ! -L $fragment && -f $fragment ]] && grep -qx '# Managed by PiWeb deploy.sh' "$fragment" \
    || fail "An unmanaged $unit_name already exists: $fragment"
fi

for dir in "$root" "$runtime" "$releases"; do
  if [[ -e $dir || -L $dir ]]; then
    [[ ! -L $dir && -d $dir && $(stat -c '%u' "$dir") == "$my_uid" \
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

if [[ -n ${PIWEB_OTA_BASE:-} && $old_target != "$PIWEB_OTA_BASE" ]]; then
  fail "Installed release changed while update was preparing (expected $PIWEB_OTA_BASE, found ${old_target:-none})."
fi

was_active=0
if systemctl --user is-active --quiet "$unit_name"; then
  was_active=1
fi
first_install=0
if [[ -z $old_target && ! -d $data_dir ]]; then
  first_install=1
fi

read_endpoint() {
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

connect_host() {
  case $1 in
    ''|0.0.0.0) printf '127.0.0.1' ;;
    ::|'[::]') printf '[::1]' ;;
    *:*) [[ $1 == \[*\] ]] && printf '%s' "$1" || printf '[%s]' "$1" ;;
    *) printf '%s' "$1" ;;
  esac
}

wait_healthy() {
  local host=$1 port=$2 headers_file=$3
  local attempt origin="http://$(connect_host "$host"):${port}"
  for ((attempt = 0; attempt < 30; attempt++)); do
    if systemctl --user is-active --quiet "$unit_name" \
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

stage=$(mktemp -d "$root/.piweb-deploy.XXXXXXXX")
release= transaction=0 committed=0 started=0 enable_attempted=0 was_enabled=0 unit_touched=0 selector_touched=0
selector_tmp= selector_json_tmp= unit_tmp=
chmod 0755 "$stage"

switch_current() {
  local target=$1
  rm -f -- "$selector_tmp" "$selector_json_tmp"
  ln -sT -- "$target" "$selector_tmp" && mv -Tf -- "$selector_tmp" "$current" || return 1
  printf '{\n  "release": "%s"\n}\n' "$target" >"$selector_json_tmp" && mv -Tf -- "$selector_json_tmp" "$current_json"
}

install_unit() {
  mkdir -p -- "$unit_dir"
  install -m 0644 "$1" "$unit_tmp" && mv -Tf -- "$unit_tmp" "$unit_file"
}

rollback() {
  local ok=0 boot_ok=0
  if ((started)); then
    systemctl --user stop "$unit_name" || ok=1
  fi
  if ((enable_attempted && !was_enabled)); then
    systemctl --user disable "$unit_name" || boot_ok=1
  fi
  if ((selector_touched)); then
    if [[ -n $old_target ]]; then
      switch_current "$old_target" || ok=1
    else
      rm -f -- "$current" "$current_json" || ok=1
    fi
  fi
  if ((unit_touched)); then
    if [[ -n $fragment ]]; then
      install_unit "$stage/previous.service" || ok=1
    else
      rm -f -- "$unit_file" || ok=1
    fi
    systemctl --user daemon-reload || ok=1
  fi
  ((ok == 0)) || return 1
  if ((was_active)); then
    systemctl --user reset-failed "$unit_name" || true
    systemctl --user start "$unit_name" || return 1
    IFS=$'\t' read -r old_host old_port < <(read_endpoint "$current/node" "$config_file")
    wait_healthy "$old_host" "$old_port" "$stage/rollback.headers" || return 1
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
  if [[ -n $selector_json_tmp ]]; then rm -f -- "$selector_json_tmp"; fi
  if [[ -n $unit_tmp ]]; then rm -f -- "$unit_tmp"; fi
  rm -rf -- "$stage"
  exit "$status"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

node_ok() {
  [[ -x $1/node && -x $1/npm ]] && "$1/node" -e '
    const [major, minor] = process.versions.node.split(".").map(Number);
    process.exit(Number(!(major > 22 || (major === 22 && minor >= 19))));
  '
}

node_bin=
if command -v node >/dev/null 2>&1; then
  cand_bin=$(dirname -- "$(command -v node)")
  if node_ok "$cand_bin"; then node_bin=$cand_bin; fi
fi
if [[ -z $node_bin ]] && node_ok /usr/bin; then
  node_bin=/usr/bin
fi
if [[ -z $node_bin ]]; then
  case $(uname -m) in
    x86_64) arch=x64 ;;
    aarch64) arch=arm64 ;;
    *) fail 'Install Node.js >=22.19 with npm on PATH for this architecture.' ;;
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
    mkdir -p -- "$runtime"
    mkdir "$stage/node"
    tar -xJf "$stage/$archive" -C "$stage/node" --strip-components=1 --no-same-owner --no-same-permissions
    node_ok "$stage/node/bin" || fail 'Downloaded Node.js is incompatible with this system.'
    [[ ! -e $node_dir && ! -L $node_dir ]] || fail "Could not use existing runtime: $node_dir"
    mv -T -- "$stage/node" "$node_dir"
  fi
fi

IFS=$'\t' read -r app_host app_port < <(read_endpoint "$node_bin/node" "$config_file")
if ((first_install)) && [[ -n $(ss -H -ltn "sport = :$app_port") ]]; then
  fail "TCP port $app_port is already in use. Configure a free port in $config_file."
fi

trusted_path() {
  local safe
  [[ ! -L $1 && ( -d $1 || -f $1 ) ]] || return 1
  safe=$(find "$1" -maxdepth 0 -uid "$my_uid" ! -perm /022 -printf yes) || return 1
  [[ $safe == yes ]]
}
trusted_tree() {
  local unsafe
  [[ -d $1 && ! -L $1 ]] || return 1
  unsafe=$(find "$1" \( ! -uid "$my_uid" -o \( ! -type l -a -perm /022 \) -o ! \( -type d -o -type f -o -type l \) \) -print -quit) || return 1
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
mkdir -p -- "$build"
signet_archive=node-signet-1.0.0.tgz
npm_tree=$build/node_modules
if [[ -n $previous ]] && trusted_path "$previous/package.json" && trusted_path "$previous/package-lock.json" \
    && trusted_path "$previous/vendor" && trusted_path "$previous/vendor/$signet_archive" \
    && cmp -s "$previous/vendor/$signet_archive" "$source_dir/vendor/$signet_archive" \
    && trusted_tree "$previous/node_modules" && same_package_inputs "$previous" "$source_dir"; then
  npm_tree=$previous/node_modules
  printf 'PiWeb: reusing unchanged npm dependencies.\n'
else
  mkdir -p -- "$build/vendor"
  install -m 0644 "$source_dir/"{package.json,package-lock.json} "$build/"
  install -m 0644 "$source_dir/vendor/$signet_archive" "$build/vendor/"
  (cd "$build"; env HOME="$build" PATH="$node_bin:/usr/local/bin:/usr/bin:/bin" "$node_bin/npm" ci --omit=dev --no-audit --no-fund)
fi

pkg_version=$("$node_bin/node" -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).version || "0.0.0")' "$source_dir/package.json")
[[ $pkg_version =~ ^[A-Za-z0-9._-]+$ ]] || pkg_version=0.0.0

mkdir -p -- "$releases"
release=$(mktemp -d "$releases/release.${pkg_version}.XXXXXXXX")
release_id=${release##*/}
selector_tmp=$root/.current-$release_id
selector_json_tmp=$root/.current-json-$release_id

for dir in "${release_dirs[@]}"; do
  mkdir "$release/$dir"
  rsync -rt --chmod=D755,F644 "$source_dir/$dir/" "$release/$dir/"
done
install -m 0644 "$source_dir/"{package.json,package-lock.json,server.mjs,start.cmd,piweb.config.example.json} "$release/"
install -m 0755 "$source_dir/"{start.mjs,start.sh,deploy.sh} "$release/"
mkdir -p -- "$release/deploy"
install -m 0644 "${deploy_paths[@]}" "$release/deploy/"
ln -sT -- "$node_bin/node" "$release/node"
printf '%s\n' "$node_digest" >"$release/.dependency-runtime"
if [[ -f $source_dir/README.md ]]; then install -m 0644 "$source_dir/README.md" "$release/"; fi
mkdir "$release/node_modules"
rsync -rlt --safe-links "$npm_tree/" "$release/node_modules/"
chmod 0755 "$release"

# Initialize 6 canonical writable data subdirs (matching core/instance-paths.mjs).
install -d -m 0700 "$data_dir"
for dir in config sessions workspace agent .cache .tmp; do
  if [[ ! -e $data_dir/$dir && ! -L $data_dir/$dir ]]; then
    install -d -m 0700 "$data_dir/$dir"
  fi
  [[ ! -L $data_dir/$dir && -d $data_dir/$dir ]] || fail "Invalid data directory: $data_dir/$dir"
done
install -d -m 0700 "$data_dir/agent/skills" "$data_dir/agent/extensions"
if [[ ! -e $config_file ]]; then
  (umask 077; printf '{\n  "host": "%s",\n  "port": %s,\n  "workspaceDir": "./workspace"\n}\n' "$default_host" "$default_port" >"$config_file")
fi

cat >"$stage/$unit_name" <<UNIT
# Managed by PiWeb deploy.sh
[Unit]
Description=PiWeb ($root)
After=network.target

[Service]
Type=simple
WorkingDirectory=$root
Environment=PATH=$node_bin:/usr/local/bin:/usr/bin:/bin
Environment=PIWEB_ROOT=$root
Environment=PIWEB_UPDATE_MODE=systemd
Environment=PIWEB_SYSTEMD_UNIT=$unit_name
Environment=SIGNET_COOKIE_SECURE=1
Delegate=memory
OOMPolicy=stop
ExecStart=/usr/bin/bash $current/deploy/start-managed.sh $current/node $current/server.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
UMask=0077

[Install]
WantedBy=default.target
UNIT

if [[ -n $fragment ]]; then
  cp -- "$fragment" "$stage/previous.service"
fi
if systemctl --user is-enabled --quiet "$unit_name"; then
  was_enabled=1
fi
mkdir -p -- "$unit_dir"
unit_tmp=$(mktemp "$unit_file.new.XXXXXXXX")

transaction=1
if [[ ${PIWEB_OTA_RESTART_REPORT:-} == 1 ]]; then
  printf 'restarting\n' >&3 2>/dev/null || true
fi
if ((was_active)); then
  systemctl --user stop "$unit_name"
fi
selector_touched=1
switch_current "releases/$release_id"
unit_touched=1
install_unit "$stage/$unit_name"
systemctl --user daemon-reload

started=1
if ! systemctl --user start "$unit_name"; then
  journalctl --user -u "$unit_name" -n 30 --no-pager >&2 || true
  fail "Service $unit_name failed to start on the new release."
fi
IFS=$'\t' read -r app_host app_port < <(read_endpoint "$current/node" "$config_file")
if ! wait_healthy "$app_host" "$app_port" "$stage/health.headers"; then
  journalctl --user -u "$unit_name" -n 30 --no-pager >&2 || true
  fail "Service $unit_name did not pass its local HTTP check on the new release."
fi

if ((first_install || !was_enabled)); then
  enable_attempted=1
  systemctl --user enable "$unit_name"
fi
committed=1

printf '\nPiWeb %s deployed at %s (%s)\n' "$pkg_version" "$root" "$release_id"
printf 'Service: %s (http://%s:%s)\n' "$unit_name" "$app_host" "$app_port"
printf 'Nginx HTTPS template: %s/current/deploy/nginx.conf\n' "$root"
printf 'Status / logs: systemctl --user status %s | journalctl --user -u %s -o cat\n' "$unit_name" "$unit_name"
if command -v loginctl >/dev/null 2>&1; then
  linger=$(loginctl show-user "${USER:-$(id -un)}" -p Linger --value 2>/dev/null || true)
  if [[ $linger != yes ]]; then
    printf 'Tip: enable boot/post-logout persistence with: loginctl enable-linger %s\n' "${USER:-$(id -un)}"
  fi
fi
