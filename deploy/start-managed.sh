#!/usr/bin/env bash
set -euo pipefail

# Give PiWeb and its children a single memory budget without a privileged helper.
# systemd owns the service cgroup; only the delegated child is changed here.
setup_memory_group() {
  local group= hierarchy controllers leaf bytes=max
  while IFS=: read -r hierarchy controllers group; do
    [[ $hierarchy == 0 && -z $controllers ]] && break
    group=
  done </proc/self/cgroup
  [[ ( $group == */piweb.service || $group == */piweb-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f].service ) && $group != *..* ]] || return 1
  group=/sys/fs/cgroup$group
  read -r controllers <"$group/cgroup.controllers" || return 1
  [[ " $controllers " == *' memory '* ]] || return 1
  leaf=$group/runtime
  mkdir -p "$leaf" || return 1
  printf '%s\n' "$$" >"$leaf/cgroup.procs" || return 1
  printf '+memory\n' >"$group/cgroup.subtree_control" || return 1
  if ((limit > 0)); then bytes=$((limit * 1024 * 1024)); fi
  printf '%s\n' "$bytes" >"$leaf/memory.max" || return 1
}

resolve_data_dir() {
  if [[ -n ${PIWEB_DATA_DIR:-} ]]; then
    printf '%s\n' "$PIWEB_DATA_DIR"
    return 0
  fi
  if [[ -n ${PIWEB_ROOT:-} ]]; then
    printf '%s/data\n' "$PIWEB_ROOT"
    return 0
  fi
  return 1
}

unset PIWEB_MEMORY_LIMIT_ACTIVE
limit=0
data_dir=$(resolve_data_dir) || {
  printf 'PiWeb: could not resolve data directory for memory limit.\n' >&2
  exit 1
}
file=$data_dir/config/memory-limit
if [[ -e $file || -L $file ]]; then
  if ! { [[ -f $file && ! -L $file ]] && IFS= read -r limit <"$file" &&
    [[ $limit == 0 || ( $limit =~ ^[1-9][0-9]{2,5}$ && $limit -ge 256 ) ]]; }; then
    printf 'PiWeb: invalid saved memory limit in %s; remove it to restore defaults.\n' "$file" >&2
    exit 1
  fi
fi

if setup_memory_group 2>/dev/null; then
  export PIWEB_MEMORY_LIMIT_ACTIVE=$limit
elif ((limit > 0)); then
  printf 'PiWeb: could not enforce saved memory limit (%s MiB); remove %s to start without a limit.\n' "$limit" "$file" >&2
  exit 1
fi

exec "$@"
