#!/usr/bin/env bash
# Checks each APK given: it bundles the static export, its Capacitor config has no
# server block, it holds no dev preview, and no Supabase key in plain form other
# than the anon key it was built with.
#
# EXPECTED_ANON_KEY (optional, environment only): the anon key the build used, a
# JWT or an sb_publishable_ key. When set, the APK must hold it, and every JWT or
# sb_publishable_ key in it must equal it. When unset or empty (a placeholder
# build), the APK must hold the placeholder key and no JWT or sb_publishable_ key.
# An sb_secret_ key always fails. Every entry of the APK is scanned. This catches
# accidents, not a hostile commit (a key split across two strings passes).
# Prints no key. Run from the repository root.
set -euo pipefail
set +x
# Bytes, not characters: an APK is binary, and tr and grep in a UTF-8 locale stop on invalid bytes.
export LC_ALL=C

[ "$#" -gt 0 ] || { echo "usage: check-apk.sh APK..."; exit 2; }
expected=${EXPECTED_ANON_KEY-}
placeholder=ci-placeholder-anon-key
key_re='eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+|sb_(publishable|secret)_[A-Za-z0-9_-]{20,}'

for apk in "$@"; do
  test -f "$apk" || { echo "Missing $apk"; exit 1; }
  # One listing in a variable: "unzip | grep -q" can fail under pipefail when grep stops early.
  entries=$(unzip -Z1 "$apk")
  grep -qx 'assets/public/index.html' <<<"$entries" || { echo "$apk has no bundled index.html"; exit 1; }
  config=$(unzip -p "$apk" assets/capacitor.config.json)
  if grep -q '"server"' <<<"$config"; then
    echo "The Capacitor config in $apk has a server block"; exit 1
  fi
  if grep -q '^assets/public/dev/' <<<"$entries"; then
    echo "$apk holds the dev preview"; exit 1
  fi

  # Every entry, with each NUL byte turned into a line break: the shell drops NULs, and
  # deleting them would glue a string to the byte after it.
  content=$(unzip -p "$apk" | tr '\000' '\n') || { echo "Could not read $apk"; exit 1; }
  rc=0
  found=$(grep -aoE "$key_re" <<<"$content") || rc=$?
  [ "$rc" -le 1 ] || { echo "grep failed ($rc) while checking $apk for keys"; exit 1; }
  if [ -n "$found" ]; then
    keys=$(sort -u <<<"$found")
    while IFS= read -r key; do
      case "$key" in
        sb_secret_*) echo "$apk holds a Supabase secret key (sb_secret_)"; exit 1 ;;
      esac
      [ -n "$expected" ] || { echo "$apk holds a Supabase key but was built without one"; exit 1; }
      [ "$key" = "$expected" ] || { echo "$apk holds a Supabase key that is not the anon key it was built with"; exit 1; }
    done <<<"$keys"
  fi
  # Shell comparisons, so the key is never on a command line.
  if [ -n "$expected" ]; then
    [[ $content == *"$expected"* ]] || { echo "$apk does not hold the anon key it was built with"; exit 1; }
  else
    [[ $content == *"$placeholder"* ]] || { echo "$apk holds neither a real nor the placeholder key"; exit 1; }
  fi
  echo "checked $apk"
done
