#!/usr/bin/env bash
# Checks the static export that CI builds for the website and for the Android app:
# no server routes, no dev preview or debug code, and no prerendered not-set-up note.
# Run from the repository root. ci.yml runs it in the web job and in the android job.
set -euo pipefail

test -f out/index.html || { echo "out/index.html is missing"; exit 1; }
test ! -e out/api || { echo "The export has server routes (out/api)"; exit 1; }
test ! -e out/dev || { echo "The export holds the dev preview (out/dev)"; exit 1; }

# Fails on a match. grep exits 1 for no match and 2 for an error, such as an unreadable file,
# and an error must not read as a clean export.
refuse() {
  local message=$1 rc=0
  shift
  grep "$@" || rc=$?
  case $rc in
    0) echo "$message"; exit 1 ;;
    1) ;;
    *) echo "grep failed ($rc) while checking: $message"; exit 1 ;;
  esac
}
refuse "The build holds dev preview or debug code" -rqE 'pf-dev-preview-state|preview-pass|Dev preview|Debug Console' out
# Pages are prerendered with no Supabase client. They must show the
# loading screen until the script runs, never the not-set-up note.
refuse "An exported page holds the not-set-up note" -rlq --include='*.html' 'This app is not set up yet' out
echo "The export passed its checks"
