#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

root=/opt/piweb
data=$root/data
home=$root/home
account=piweb
unit=piweb.service
port=5599
node_version=v22.22.0
runtime=/opt/piweb-runtime
source_dir=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")
unit_file=/etc/systemd/system/$unit
releases=$root/releases
current=$root/current

deploy_files=(nginx.conf start-managed.sh update.mjs enable-updates.sh piweb-update.socket piweb-update@.service)
deploy_paths=()
for file in "${deploy_files[@]}"; do deploy_paths+=("$source_dir/deploy/$file"); done
release_dirs=(core features public routes shared vendor)
bundled_extensions=(browser schedule)

fail() { printf 'PiWeb: %s\n' "$*" >&2; exit 1; }
check_package() {
  local file dir ext
  for dir in "${release_dirs[@]}"; do
    [[ -d $source_dir/$dir ]] || fail "Incomplete release: $dir/ is missing."
  done
  for file in "$source_dir/"{package.json,package-lock.json,server.mjs,vendor/node-signet-1.0.0.tgz,features/updates/releases.mjs,features/updates/service.mjs} "${deploy_paths[@]}"; do
    [[ -f $file ]] || fail "Incomplete release: ${file#"$source_dir/"} is missing."
  done
  for ext in "${bundled_extensions[@]}"; do
    for file in "$source_dir/extensions/$ext/"{*.js,package.json,index.js}; do
      [[ -f $file ]] || fail "Incomplete release: ${file#"$source_dir/"} is missing."
    done
  done
}
if [[ ${1:-} == --check-package && $# == 1 ]]; then
  check_package
  exit 0
fi
(($# == 0)) || fail 'Usage: bash deploy.sh [--check-package]'
[[ $EUID == 0 ]] || fail 'Run sudo bash deploy.sh.'
[[ $(uname -s) == Linux && -d /run/systemd/system ]] || fail 'Linux with systemd is required.'
# Older updater services invoke this script with a PATH that omits system administration tools.
export PATH="${PATH:+$PATH:}/usr/local/sbin:/usr/sbin:/sbin"
for cmd in curl rsync ss runuser useradd usermod getent flock sha256sum tar xz systemctl journalctl nologin; do
  command -v "$cmd" >/dev/null || fail "Missing system command: $cmd"
done
check_package
exec 9>/run/piweb-deploy.lock
flock -n 9 || fail 'Another PiWeb deployment is in progress.'
if [[ -n ${PIWEB_OTA_BASE:-} && $(readlink -- "$current" || true) != "$PIWEB_OTA_BASE" ]]; then
  fail 'Installed version changed while the update was being prepared.'
fi

# Do not adopt an unrelated service or a directory writable by an existing service.
systemctl show -p Version --value >/dev/null || fail 'Could not reach systemd.'
fragment=$(systemctl show -p FragmentPath --value "$unit" 2>/dev/null || true)
if [[ -n $fragment ]]; then
  [[ $fragment == "$unit_file" && ! -L $fragment && -f $fragment ]] && grep -qx '# Managed by PiWeb deploy.sh' "$fragment" \
    || fail "An unmanaged $unit already exists."
fi
was_active=0
if systemctl is-active --quiet "$unit"; then
  was_active=1
elif [[ -n $(ss -H -ltn "sport = :$port") ]]; then
  fail "TCP port $port is already in use."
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
  [[ $old_target =~ ^releases/release\.[[:alnum:]]{8}$ && ! -L $root/$old_target && -f $root/$old_target/server.mjs ]] \
    || fail "Invalid current release: $current"
fi

stage=$(mktemp -d /opt/.piweb-deploy.XXXXXXXX)
release= transaction=0 committed=0 started=0 enable_attempted=0 was_enabled=0 unit_touched=0 selector_touched=0 home_touched=0
link_paths=() link_targets=() link_backups=() link_owners=()
selector_tmp= unit_tmp=
chmod 0755 "$stage"

as_piweb() { runuser -u "$account" -- "$@" 3>&-; }
account_home() { getent passwd "$account" | cut -d: -f6; }
link_as() {
  local owner=$1
  shift
  if [[ $owner == "$account" ]]; then as_piweb "$@"; else "$@"; fi
}
switch_current() {
  rm -f -- "$selector_tmp" && ln -sT -- "$1" "$selector_tmp" && mv -Tf -- "$selector_tmp" "$current"
}
install_unit() {
  install -m 0644 "$1" "$unit_tmp" && mv -Tf -- "$unit_tmp" "$unit_file"
}
wait_healthy() {
  local attempt origin=http://127.0.0.1:$port
  for ((attempt = 0; attempt < 30; attempt++)); do
    if systemctl is-active --quiet "$unit" \
      && curl --noproxy '*' -fsS --max-time 2 "$origin/setup.html" -o /dev/null 2>/dev/null \
      && curl --noproxy '*' -sS --max-time 2 -D "$stage/health.headers" -o /dev/null "$origin/api/site/access" 2>/dev/null \
      && grep -qE '^HTTP/[^ ]+ 401 ' "$stage/health.headers" \
      && grep -qiE '^x-pi-site-entry: login[[:space:]]*$' "$stage/health.headers"; then
      return 0
    fi
    sleep 1
  done
  return 1
}
rollback() {
  local i path target backup owner ok=0 boot_ok=0
  if ((started)); then systemctl stop "$unit" || return 1; fi
  if ((enable_attempted && !was_enabled)); then systemctl disable "$unit" || boot_ok=1; fi
  if ((selector_touched)); then
    if [[ -n $old_target ]]; then switch_current "$old_target" || ok=1
    else rm -f -- "$current" || ok=1; fi
  fi
  for ((i = ${#link_paths[@]}-1; i >= 0; i--)); do
    path=${link_paths[i]} target=${link_targets[i]} backup=${link_backups[i]} owner=${link_owners[i]}
    if link_as "$owner" test -L "$path" && [[ $(link_as "$owner" readlink -- "$path") == "$target" ]]; then
      link_as "$owner" rm -- "$path" || ok=1
    fi
    if link_as "$owner" test -e "$backup" || link_as "$owner" test -L "$backup"; then
      link_as "$owner" mv -T -- "$backup" "$path" || ok=1
    fi
  done
  if ((unit_touched)); then
    if [[ -n $fragment ]]; then install_unit "$stage/previous.service" || ok=1
    else rm -f -- "$unit_file" || ok=1; fi
    systemctl daemon-reload || ok=1
  fi
  if ((home_touched)) && [[ $(account_home) != "$previous_home" ]]; then
    usermod --home "$previous_home" "$account" || ok=1
  fi
  ((ok == 0)) || return 1
  if ((was_active)); then
    systemctl reset-failed "$unit" || true
    systemctl start "$unit" && wait_healthy || return 1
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
    install -d -m 0755 "$runtime"
    mkdir "$stage/node"
    tar -xJf "$stage/$archive" -C "$stage/node" --strip-components=1 --no-same-owner --no-same-permissions
    node_ok "$stage/node/bin" || fail 'Downloaded Node.js is incompatible with this system.'
    [[ ! -e $node_dir && ! -L $node_dir ]] || fail "Could not use existing runtime: $node_dir"
    mv -T -- "$stage/node" "$node_dir"
  fi
fi

if ! getent passwd "$account" >/dev/null; then
  useradd --system --user-group --home-dir "$home" --no-create-home --shell "$(command -v nologin)" "$account"
fi
previous_home=$(account_home)
[[ $(id -u "$account") != 0 && ( $previous_home == "$root" || $previous_home == "$home" ) ]] \
  || fail "Existing $account account is not dedicated to $root."
group=$(id -gn "$account")

# Only reuse artifacts from the root-owned, immutable installed release.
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
  if [[ -f $receipt ]] && trusted_path "$receipt"; then
    [[ $(<"$receipt") == "$node_digest" ]]
  else
    # Legacy releases can reuse the installer's versioned Node, but not a
    # system Node that may have been replaced in place since installation.
    [[ ! -e $receipt && ! -L $receipt && $node_bin == "$runtime"/node-v*-linux-*/bin ]]
  fi
}
same_package_inputs() {
  "$node_bin/node" - "$@" <<'NODE'
const { existsSync, readFileSync } = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const { join } = require('node:path');
const [, , previous, source, browser] = process.argv;
function inputs(dir) {
  const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  const manifest = read('package.json');
  // A release version bump does not change its dependency graph.
  delete manifest.version;
  if (browser) return [manifest];
  const lock = read('package-lock.json');
  delete lock.version;
  delete lock.packages[''].version;
  return [manifest, lock];
}
try {
  const installed = inputs(previous);
  const complete = browser || Object.keys(installed[0].dependencies ?? {}).every(name =>
    existsSync(join(previous, 'node_modules', name, 'package.json')));
  process.exitCode = Number(!complete || !isDeepStrictEqual(installed, inputs(source)));
} catch { process.exitCode = 1; }
NODE
}
previous=
if [[ -n $old_target ]] && trusted_path "$root/$old_target" && same_runtime "$root/$old_target"; then
  previous=$root/$old_target
fi

# Prepare dependencies without root and before interrupting the running service.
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

# The browser extension has a separate dependency set and Chromium build.
browser_path=extensions/browser
browser_stage=$stage/browser
browser_run() (
  cd "$browser_stage" || exit 1
  as_piweb env HOME="$build" PATH="$node_bin:/usr/bin:/bin" \
    PLAYWRIGHT_BROWSERS_PATH="$browser_stage/.browsers" "$@"
)
check_browser() {
  browser_run "$node_bin/node" -e '
    const { chromium } = require("playwright");
    (async () => {
      const browser = await chromium.launch({ timeout: 15000 });
      await browser.close();
    })().catch(error => { console.error(error); process.exitCode = 1; });
  '
}
reuse_browser() {
  [[ -n $previous ]] && trusted_path "$previous/extensions" \
    && trusted_path "$previous/$browser_path" && trusted_path "$previous/$browser_path/package.json" \
    && same_package_inputs "$previous/$browser_path" "$source_dir/$browser_path" browser \
    && trusted_tree "$previous/$browser_path/node_modules" && trusted_tree "$previous/$browser_path/.browsers" || return 1
  browser_stage=$previous/$browser_path
  check_browser
}
if reuse_browser; then
  printf 'PiWeb: reusing unchanged Playwright and Chromium.\n'
else
  browser_stage=$stage/browser
  install -d -m 0755 -o "$account" -g "$group" "$browser_stage"
  install -m 0644 "$source_dir/$browser_path/package.json" "$browser_stage/"
  browser_run "$node_bin/npm" install --no-package-lock --ignore-scripts --omit=dev --no-audit --no-fund
  browser_run "$node_bin/node" node_modules/playwright/cli.js install chromium
  check_browser || fail 'Chromium could not start. Check the Playwright system requirements and retry.'
fi

# Assemble a self-contained release before touching the active service. Copy dependencies
# rather than moving service-account-owned build directories into the installed code.
install -d -m 0755 "$root" "$releases" "$root/deploy"
release=$(mktemp -d "$releases/release.XXXXXXXX")
release_id=${release##*/}
selector_tmp=$root/.current-$release_id
for dir in "${release_dirs[@]}"; do
  mkdir "$release/$dir"
  rsync -rt --chmod=D755,F644 "$source_dir/$dir/" "$release/$dir/"
done
install -m 0644 "$source_dir/"{package.json,package-lock.json,server.mjs} "$release/"
install -d -m 0755 "$release/deploy"
install -m 0644 "${deploy_paths[@]}" "$release/deploy/"
install -m 0755 "$source_dir/deploy.sh" "$release/deploy.sh"
ln -sT -- "$node_bin/node" "$release/node"
printf '%s\n' "$node_digest" >"$release/.dependency-runtime"
if [[ -f $source_dir/README.md ]]; then install -m 0644 "$source_dir/README.md" "$release/"; fi
mkdir "$release/node_modules"
rsync -rlt --safe-links "$npm_tree/" "$release/node_modules/"
for ext in "${bundled_extensions[@]}"; do
  install -d -m 0755 "$release/extensions/$ext"
  install -m 0644 "$source_dir/extensions/$ext/"{*.js,package.json} "$release/extensions/$ext/"
done
for dir in node_modules .browsers; do
  mkdir "$release/extensions/browser/$dir"
  rsync -rlt --safe-links "$browser_stage/$dir/" "$release/extensions/browser/$dir/"
done

if [[ ! -e $data && ! -L $data ]]; then
  install -d -m 0700 -o "$account" -g "$group" "$data"
fi
[[ ! -L $data && -d $data ]] || fail "Invalid data directory: $data"
as_piweb test -w "$data" || fail "Not writable by $account: $data"
for dir in config sessions workspace agent .cache .tmp; do
  if [[ ! -e $data/$dir && ! -L $data/$dir ]]; then
    install -d -m 0700 -o "$account" -g "$group" "$data/$dir"
  fi
  [[ ! -L $data/$dir && -d $data/$dir ]] || fail "Invalid data directory: $data/$dir"
  as_piweb test -w "$data/$dir" || fail "Not writable by $account: $data/$dir"
done
if [[ ! -e $home && ! -L $home ]]; then
  install -d -m 0700 -o "$account" -g "$group" "$home"
fi
[[ ! -L $home && -d $home && -z $(find "$home" -maxdepth 0 -perm /077 -print) ]] \
  && as_piweb bash -c '[[ -O $1 && -r $1 && -w $1 && -x $1 ]]' _ "$home" \
  || fail "Unsafe home directory: $home"

# Extensions live strictly in $data/agent/extensions/ (Pi's canonical agentDir/extensions).
# Fresh installs seed the bundled extensions; upgrades update only extensions the user kept.
extensions=$data/agent/extensions
fresh_extensions=0
if [[ ! -e $extensions && ! -L $extensions ]]; then
  fresh_extensions=1
  as_piweb mkdir -p -- "$extensions"
fi
[[ ! -L $extensions && -d $extensions ]] || fail "Invalid extensions directory: $extensions"
for ext in "${bundled_extensions[@]}"; do
  if ((fresh_extensions)) || [[ -d $extensions/$ext && ! -L $extensions/$ext ]]; then
    as_piweb mkdir -p -- "$extensions/$ext"
    as_piweb rsync -rt --exclude 'data/' "$release/extensions/$ext/" "$extensions/$ext/"
  fi
done
chmod 0755 "$release"

cat >"$stage/$unit" <<UNIT
# Managed by PiWeb deploy.sh
[Unit]
Description=PiWeb
After=network.target

[Service]
Type=simple
User=$account
Group=$group
WorkingDirectory=$root
Environment=HOME=$home
Environment=PATH=$node_bin:/usr/bin:/bin
Environment=HOST=127.0.0.1
Environment=PORT=$port
Environment=PIWEB_DATA_DIR=$data
Environment=PIWEB_UPDATE_SOCKET=/run/piweb-update/control.sock
Environment=PIWEB_UPDATE_STATUS=$root/updates/status.json
Environment=SIGNET_COOKIE_SECURE=1
Environment=PIWEB_DIAGNOSTICS_LOG=$data/config/client-diagnostics.log
Delegate=memory
OOMPolicy=stop
ExecStart=/usr/bin/bash $current/deploy/start-managed.sh $node_bin/node $current/server.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
UMask=0077

[Install]
WantedBy=multi-user.target
UNIT
if [[ -n $fragment ]]; then
  cp -- "$fragment" "$stage/previous.service"
  if systemctl is-enabled --quiet "$unit"; then was_enabled=1; fi
fi
unit_tmp=$(mktemp "$unit_file.new.XXXXXXXX")

# These stable entry points are migrated once. Subsequent deployments change only
# the selector, so the bundled extension code switches with the server and browser assets.
link_entry() {
  local owner=$1 path=$2 target=$3 backup
  if link_as "$owner" test -L "$path" && [[ $(link_as "$owner" readlink -- "$path") == "$target" ]]; then return; fi
  backup=${path%/*}/.piweb-legacy-$release_id-${path##*/}
  if link_as "$owner" test -e "$backup" || link_as "$owner" test -L "$backup"; then
    fail "Legacy backup already exists: $backup"
  fi
  link_paths+=("$path") link_targets+=("$target") link_backups+=("$backup") link_owners+=("$owner")
  if link_as "$owner" test -e "$path" || link_as "$owner" test -L "$path"; then
    link_as "$owner" mv -T -- "$path" "$backup"
  fi
  link_as "$owner" ln -sT -- "$target" "$path"
}
transaction=1
# The updater's private pipe survives the web restart. A manual deployment has no listener.
if [[ ${PIWEB_OTA_RESTART_REPORT:-} == 1 ]]; then printf 'restarting\n' 2>/dev/null >&3 || true; fi
if [[ -n $fragment ]]; then systemctl stop "$unit"; fi
if [[ $previous_home == "$root" ]]; then
  home_touched=1
  usermod --home "$home" "$account" || fail "Could not change the home directory for $account. Close other $account sessions and try again."
fi
link_entry root "$root/deploy.sh" "$current/deploy.sh"
link_entry root "$root/deploy/nginx.conf" "$current/deploy/nginx.conf"
selector_touched=1
switch_current "releases/$release_id"
unit_touched=1
install_unit "$stage/$unit"
systemctl daemon-reload
started=1
if ! systemctl start "$unit" || ! wait_healthy; then
  journalctl -u "$unit" -n 30 --no-pager >&2 || true
  fail 'New release did not pass its local HTTP check.'
fi
enable_attempted=1
systemctl enable "$unit"
committed=1
if ! bash "$release/deploy/enable-updates.sh"; then
  printf 'PiWeb: in-app updates are unavailable; manual deployment still works.\n' >&2
fi
printf '\nPiWeb ready: http://127.0.0.1:%s\nNginx HTTPS template: %s/deploy/nginx.conf\nFirst-run setup code: sudo journalctl -u %s -o cat\n' "$port" "$root" "$unit"
