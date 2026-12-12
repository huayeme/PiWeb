#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

source_dir=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
node_version=v22.22.0

fail() { printf 'PiWeb: %s\n' "$*" >&2; exit 1; }

node_ok() {
  [[ -x $1/node && -x $1/npm ]] && "$1/node" -e '
    const [major, minor] = process.versions.node.split(".").map(Number);
    process.exit(Number(!(major > 22 || (major === 22 && minor >= 19))));
  ' 2>/dev/null
}

resolve_root() {
  local arg_root= i=1
  while ((i <= $#)); do
    local a=${!i}
    if [[ $a == --root && $((i + 1)) -le $# ]]; then
      local next=$((i + 1))
      arg_root=${!next}
      break
    elif [[ $a == --root=* ]]; then
      arg_root=${a#--root=}
      break
    fi
    ((i++))
  done

  if [[ -n $arg_root ]]; then
    printf '%s\n' "$arg_root"
  elif [[ -n ${PIWEB_ROOT:-} ]]; then
    printf '%s\n' "$PIWEB_ROOT"
  else
    local parent_dir
    parent_dir=$(dirname -- "$source_dir")
    if [[ $(basename -- "$parent_dir") == releases ]]; then
      dirname -- "$parent_dir"
    elif [[ $(basename -- "$source_dir") == current ]]; then
      printf '%s\n' "$parent_dir"
    else
      printf '%s\n' "$source_dir"
    fi
  fi
}

find_node_bin() {
  local root=$1 cand_bin
  if command -v node >/dev/null 2>&1; then
    cand_bin=$(dirname -- "$(command -v node)")
    if node_ok "$cand_bin"; then printf '%s\n' "$cand_bin"; return 0; fi
  fi
  if node_ok /usr/bin; then printf '%s\n' /usr/bin; return 0; fi
  local managed_bin
  for managed_bin in "$root"/runtime/node-*/bin; do
    if [[ -d $managed_bin ]] && node_ok "$managed_bin"; then
      printf '%s\n' "$managed_bin"
      return 0
    fi
  done
  return 1
}

root=$(resolve_root "$@")
node_bin=$(find_node_bin "$root" || true)

if [[ -z $node_bin ]]; then
  [[ $EUID != 0 ]] || fail 'Run as a normal user (do not use sudo or root).'
  [[ $(uname -s) == Linux ]] || fail 'Install Node.js >=22.19 with npm on PATH.'
  case $(uname -m) in
    x86_64) arch=x64 ;;
    aarch64) arch=arm64 ;;
    *) fail 'Install Node.js >=22.19 with npm on PATH for this architecture.' ;;
  esac
  for cmd in curl sha256sum tar xz; do
    command -v "$cmd" >/dev/null || fail "Missing system command to bootstrap Node.js: $cmd"
  done
  mkdir -p -- "$root"
  root=$(cd -P -- "$root" && pwd)
  runtime=$root/runtime
  archive=node-$node_version-linux-$arch.tar.xz
  node_dir=$runtime/node-$node_version-linux-$arch
  node_bin=$node_dir/bin
  if ! node_ok "$node_bin"; then
    stage=$(mktemp -d "$root/.piweb-node.XXXXXXXX")
    trap 'rm -rf -- "$stage"' EXIT
    url=https://nodejs.org/dist/$node_version
    curl --proto '=https' --tlsv1.2 --fail --silent --show-error --retry 2 -o "$stage/SHASUMS256.txt" "$url/SHASUMS256.txt"
    curl --proto '=https' --tlsv1.2 --fail --silent --show-error --retry 2 -o "$stage/$archive" "$url/$archive"
    (cd "$stage"; awk -v file="$archive" '$2 == file {print}' SHASUMS256.txt | sha256sum --check --strict)
    mkdir -p -- "$runtime" "$stage/node"
    tar -xJf "$stage/$archive" -C "$stage/node" --strip-components=1 --no-same-owner --no-same-permissions
    node_ok "$stage/node/bin" || fail 'Downloaded Node.js is incompatible with this system.'
    [[ ! -e $node_dir && ! -L $node_dir ]] || fail "Could not use existing runtime: $node_dir"
    mv -T -- "$stage/node" "$node_dir"
    rm -rf -- "$stage"
    trap - EXIT
  fi
fi

export PATH="$node_bin:$PATH"
exec "$node_bin/node" "$source_dir/deploy.mjs" "$@"
