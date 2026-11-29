#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

[[ $EUID == 0 ]]
root=/opt/piweb
units=/etc/systemd/system
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)

fail() { printf 'PiWeb: %s\n' "$*" >&2; exit 1; }
trusted() {
  [[ ! -L $1 && $(stat -c %u -- "$1") == 0 && -z $(find "$1" -maxdepth 0 -perm /022 -print) ]]
}

gh=/usr/local/bin/gh
if [[ ! -x $gh ]]; then gh=/usr/bin/gh; fi
if [[ ! -x $gh ]] || ! help=$("$gh" attestation verify --help 2>/dev/null) \
  || [[ $help != *--bundle* || $help != *--source-ref* || $help != *--source-digest* || $help != *--signer-workflow* || $help != *--deny-self-hosted-runners* ]]; then
  fail 'a recent GitHub CLI (gh) is required for in-app updates.'
fi

updates=$root/updates
receipt=$updates/systemd-units.sha256
if [[ ! -e $updates && ! -L $updates ]]; then install -d -m 0755 "$updates"; fi
[[ -d $updates ]] && trusted "$updates" || fail 'unsafe updater directory.'

names=(piweb-update.socket piweb-update@.service)
resolved=(piweb-update.socket piweb-update@install-check.service)
socket=${names[0]}
existing=() changed=()
hash() { local sum; sum=$(sha256sum <"$1") && printf '%s\n' "${sum%% *}"; }
for i in "${!names[@]}"; do
  name=${names[i]}
  path=$units/$name
  fragment=$(systemctl show -p FragmentPath --value "${resolved[i]}" 2>/dev/null || true)
  [[ -z $fragment || $fragment == "$path" ]] || fail "will not replace an unmanaged update unit: $fragment"
  if [[ -e $path || -L $path ]]; then
    [[ -f $path ]] && trusted "$path" || fail "unsafe update unit: $path"
    existing+=("$i")
    cmp -s "$source_dir/$name" "$path" || changed+=("$i")
  else
    changed+=("$i")
  fi
done

if [[ -e $receipt || -L $receipt ]]; then
  [[ -f $receipt ]] && trusted "$receipt" || fail "unsafe unit receipt: $receipt"
  mapfile -t saved <"$receipt"
  [[ ${#saved[@]} == ${#names[@]} && ${saved[0]} =~ ^[0-9a-f]{64}$ && ${saved[1]} =~ ^[0-9a-f]{64}$ ]] || fail "invalid unit receipt: $receipt"
  for i in "${existing[@]}"; do
    path=$units/${names[i]}
    [[ $(hash "$path") == "${saved[i]}" ]] || fail "will not replace a locally modified update unit: $path"
  done
elif ((${#existing[@]})); then
  # Old installers did not leave a receipt. Recognize their units only when the
  # installed files match a single trusted release, never by a comment alone.
  matched=0
  if [[ -d $root/releases ]] && trusted "$root/releases"; then
    for release in "$root"/releases/release.????????; do
      [[ -d $release && -d $release/deploy ]] && trusted "$release" && trusted "$release/deploy" || continue
      matched=1
      for i in "${existing[@]}"; do
        name=${names[i]}
        if ! { [[ -f $release/deploy/$name ]] && trusted "$release/deploy/$name" && cmp -s "$release/deploy/$name" "$units/$name"; }; then
          matched=0
          break
        fi
      done
      ((matched == 0)) || break
    done
  fi
  ((matched)) || fail 'will not replace unrecognized update units.'
fi

stage=$(mktemp -d "$units/.piweb-update.XXXXXXXX")
next_receipt= applied=()
was_active=0 attempted_start=0 attempted_enable=0
finish() {
  local status=$? failed=0 i name
  trap '' HUP INT TERM
  # The atomic receipt rename is the commit point.
  if ((status != 0)) && [[ -z $next_receipt || -e $next_receipt ]]; then
    if ((attempted_start && !was_active)); then systemctl stop "$socket" || failed=1; fi
    if ((attempted_enable)); then systemctl disable "$socket" || failed=1; fi
    for i in "${applied[@]}"; do
      name=${names[i]}
      if [[ -f $stage/old-$name ]]; then
        mv -Tf -- "$stage/old-$name" "$units/$name" || failed=1
      else
        rm -f -- "$units/$name" || failed=1
      fi
    done
    if ((${#applied[@]})); then systemctl daemon-reload || failed=1; fi
    if ((attempted_start && was_active)); then systemctl restart "$socket" || failed=1; fi
  fi
  if [[ -n $next_receipt ]]; then rm -f -- "$next_receipt"; fi
  if ((failed)); then
    printf 'PiWeb: update unit rollback failed; retained staging directory %s.\n' "$stage" >&2
  else
    rm -rf -- "$stage"
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

next_receipt=$(mktemp "$updates/.systemd-units.XXXXXXXX")
for name in "${names[@]}"; do hash "$source_dir/$name"; done >"$next_receipt"
systemctl is-active --quiet "$socket" && was_active=1
for i in "${changed[@]}"; do
  name=${names[i]}
  if [[ -f $units/$name ]]; then cp -p -- "$units/$name" "$stage/old-$name"; fi
  install -m 0644 "$source_dir/$name" "$stage/$name"
  applied+=("$i")
  mv -Tf -- "$stage/$name" "$units/$name"
done
if ((${#applied[@]})); then systemctl daemon-reload; fi
for instance in "${resolved[@]}"; do
  [[ $(systemctl show -p LoadState --value "$instance") == loaded ]] || fail "could not load update unit: $instance"
done
if ! systemctl is-enabled --quiet "$socket"; then
  attempted_enable=1
  systemctl enable "$socket"
fi
if ((was_active)); then
  if [[ ${changed[0]:-} == 0 ]]; then
    attempted_start=1
    systemctl restart "$socket"
  fi
else
  attempted_start=1
  systemctl start "$socket"
fi
mv -Tf -- "$next_receipt" "$receipt"
