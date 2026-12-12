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
  [[ $group == */piweb-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f].service && $group != *..* ]] || return 1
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

limit=$("$1" --input-type=module -e '
  import { pathToFileURL } from "node:url";
  import path from "node:path";
  const appDir = path.dirname(path.resolve(process.argv[1]));
  const configModule = pathToFileURL(path.join(appDir, "core", "instance-config.mjs"));
  const { loadInstanceConfig } = await import(configModule);
  process.stdout.write(String(loadInstanceConfig(appDir).memoryLimitMiB));
' "$2") || {
  printf 'PiWeb: could not read the memory limit from piweb.config.json.\n' >&2
  exit 1
}
if ! setup_memory_group 2>/dev/null && ((limit > 0)); then
  printf 'PiWeb: could not enforce the configured memory limit (%s MiB). Set memoryLimitMiB to 0 in piweb.config.json to start without a limit.\n' "$limit" >&2
  exit 1
fi

exec "$@"
