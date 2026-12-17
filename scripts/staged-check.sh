#!/usr/bin/env bash
# Personal data check, run before every commit (DECISIONS.md, lib/refresh/__fixtures__/README.md).
#
#   bash scripts/staged-check.sh                     the staged diff (git diff --cached)
#   bash scripts/staged-check.sh --range A..B        every file added or changed between two commits
#   bash scripts/staged-check.sh --message FILE      also a commit message
#   bash scripts/staged-check.sh --all               every tracked file (the CI test runs this)
#
# Fails when the change adds a file from a real capture (a real/ folder or real.json anywhere under
# __fixtures__, a *-capture/ folder, a HAR or MHTML page save, an env file), an image or other binary
# outside the app's own icons (check it by hand, then list it in PF_IMAGES_CHECKED), or a line that
# looks like personal data: PAN, IFSC, Aadhaar, EPFO member id (made-up ids start ZZ), a run of 11+
# digits or a grouped account number (made-up ones start 00 or repeat one digit), an Indian mobile
# number, an email that is not a placeholder, a named personal field with a real-looking value, or a
# key. NAME_WORDS (space-separated) or PF_PRIVATE_WORDS_FILE (one entry per line, a file OUTSIDE the
# repository) add values that must never appear in a file or a file name, such as family names and
# real account numbers; they are read here and never printed. A line that must hold a made-up
# account-shaped value (a redaction test) carries the comment pf-made-up; keys and private words
# are still checked on it.
# Prints file names and check names only, never the matching text. Exit 0 clean, 1 hit, 2 error.
set -uo pipefail

mode=staged
range=""
message=""
while [ $# -gt 0 ]; do
  case $1 in
    --all) mode=all; shift ;;
    --range) mode=range; range=${2:?--range needs A..B}; shift 2 ;;
    --message) message=${2:?--message needs a file}; shift 2 ;;
    *) echo "unknown argument: $1"; exit 2 ;;
  esac
done

top=$(git rev-parse --show-toplevel) || exit 2
cd "$top" || exit 2

# File names, NUL-delimited, so a name git would quote (non-ASCII, spaces) is still checked.
files=()
case $mode in
  all) list() { git ls-files -z; } ;;
  range) list() { git diff -z --name-only --diff-filter=AMR "$range"; } ;;
  staged) list() { git diff -z --cached --name-only --diff-filter=AMR; } ;;
esac
listing=$(mktemp) || exit 2
trap 'rm -f "$listing"' EXIT
list >"$listing" || { echo "could not list files"; exit 2; }
while IFS= read -r -d '' f; do files+=("$f"); done <"$listing"

# The added text of one file, on stdout.
added_of() {
  case $mode in
    all) cat -- "$1" ;;
    range) git diff -U0 "$range" -- "$1" | grep -E '^\+' | grep -vE '^\+\+\+ ' | sed 's/^+//' ;;
    staged) git diff --cached -U0 -- "$1" | grep -E '^\+' | grep -vE '^\+\+\+ ' | sed 's/^+//' ;;
  esac
}
# A binary file: the version being added holds a NUL byte or is not text.
is_binary() {
  case $mode in
    all) [ -s "$1" ] && ! grep -Iq . -- "$1" ;;
    range) git diff --numstat "$range" -- "$1" | grep -qE '^-	-	' ;;
    staged) git diff --cached --numstat -- "$1" | grep -qE '^-	-	' ;;
  esac
}
# The app's own icon and splash artwork and the Gradle wrapper: the only binaries allowed unchecked.
allowed_binary() {
  [[ $1 =~ ^android/app/src/main/res/(mipmap|drawable)(-[a-z]+)*/(ic_launcher|ic_launcher_round|ic_launcher_foreground|splash)\.png$ ]] && return 0
  [ "$1" = android/gradle/wrapper/gradle-wrapper.jar ] && return 0
  case " ${PF_IMAGES_CHECKED:-} " in *" $1 "*) return 0 ;; esac
  return 1
}

fail=0
report() { echo "  $1: $2"; fail=1; }

words=()
if [ -n "${NAME_WORDS:-}" ]; then
  read -r -a words <<<"$NAME_WORDS"
fi
if [ -n "${PF_PRIVATE_WORDS_FILE:-}" ]; then
  case "$(cd "$(dirname "$PF_PRIVATE_WORDS_FILE")" && pwd)/" in
    "$top"/*) echo "PF_PRIVATE_WORDS_FILE must be outside the repository"; exit 2 ;;
  esac
  [ -r "$PF_PRIVATE_WORDS_FILE" ] && [ -s "$PF_PRIVATE_WORDS_FILE" ] || { echo "PF_PRIVATE_WORDS_FILE is not a readable, non-empty file"; exit 2; }
  while IFS= read -r w || [ -n "$w" ]; do [ -n "$w" ] && words+=("$w"); done <"$PF_PRIVATE_WORDS_FILE"
fi
has_word() { # stdin text; true when it holds a private word
  local text w
  text=$(cat)
  for w in "${words[@]+"${words[@]}"}"; do
    printf '%s\n' "$text" | grep -qiwF -- "$w" && return 0
  done
  return 1
}

# Checks on added text. Called in the current shell (never in a pipe), so report() sets fail.
check_text() { # $1 label, stdin: added lines
  local label=$1 raw added hit
  raw=$(cat)
  [ -z "$raw" ] && return 0
  printf '%s\n' "$raw" | grep -qE '(sb_secret_[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|eyJhbGciOi[A-Za-z0-9_-]{20,}\.eyJ)' && report "$label" key
  printf '%s\n' "$raw" | has_word && report "$label" "a private word"
  # Not personal: UUIDs, commit and file hashes (40 or 64 hex), URL userinfo; lines marked pf-made-up.
  added=$(printf '%s\n' "$raw" | grep -v 'pf-made-up' \
    | sed -E 's/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/UUID/g' \
    | sed -E 's/(^|[^0-9a-fA-F])[0-9a-fA-F]{64}([^0-9a-fA-F]|$)/\1HASH\2/g; s/(^|[^0-9a-fA-F])[0-9a-fA-F]{40}([^0-9a-fA-F]|$)/\1HASH\2/g' \
    | sed -E 's#://[^@/ "'"'"']*@#://#g')
  [ -z "$added" ] && return 0
  m() { printf '%s\n' "$added" | grep -qE -- "$1"; }
  m '\b[A-Z]{3}[ABCFGHJLPTK][A-Z][0-9]{4}[A-Z]\b' && report "$label" pan
  m '\b[A-Z]{4}0[0-9]{6}\b' && report "$label" ifsc
  m '(^|[^0-9])[2-9][0-9]{3} [0-9]{4} [0-9]{4}([^0-9]|$)' && report "$label" aadhaar
  m '\b([A-Y][A-Z]|Z[A-Y])[A-Z]{3}[0-9]{17}\b' && report "$label" epfoMemberId
  # A run of 11+ digits (account, UAN, PRAN, customer id). Made up: starts 00 or repeats one digit.
  # Timestamps are allowed: YYYYMMDDhhmmss (migration names) and epoch milliseconds.
  hit=$(printf '%s\n' "$added" | grep -oE '(^|[^0-9])[0-9]{11,}' | grep -oE '[0-9]+$' \
    | grep -vE '^00' | grep -vE '^0*([0-9])\1*$' | grep -vE '^9+0$' \
    | grep -vE '^20[0-9]{2}(0[1-9]|1[0-2])[0-3][0-9]([0-2][0-9][0-5][0-9][0-5][0-9])?$' \
    | grep -vE '^1[5-9][0-9]{11}$' || true)
  [ -n "$hit" ] && report "$label" longDigitRun
  # Grouped account and card numbers: 4-4-4(-n) and 5-5-4. Made up: first group starts 00.
  hit=$(printf '%s\n' "$added" | grep -oE '(^|[^0-9])([0-9]{4}([ -][0-9]{4}){2,}([ -][0-9]{1,4})?|[0-9]{5}[ -][0-9]{5}[ -][0-9]{4})([^0-9]|$)' \
    | grep -oE '[0-9][0-9 -]*[0-9]' | grep -vE '^00' | grep -vE '^0*([0-9])\1*([ -]0*\1*)*$' || true)
  [ -n "$hit" ] && report "$label" groupedNumber
  # Mobile: 10 digits starting 6-9, unbroken or split 5-5 or 3-3-4, after +91, 0 or nothing.
  # A split form with six or more zeros reads as amounts (75000 10000), and one inside a URL path is not a number.
  m '(^|[^0-9A-Za-z./])(\+?91[ -]?|0)?[6-9][0-9]{9}([^0-9]|$)' && report "$label" mobile
  hit=$(printf '%s\n' "$added" | grep -oE '(^|[^0-9A-Za-z./])(\+?91[ -]?|0)?([6-9][0-9]{4}[ -][0-9]{5}|[6-9][0-9]{2}[ -][0-9]{3}[ -][0-9]{4})([^0-9]|$)' \
    | grep -oE '[6-9][0-9 -]*[0-9]$|[6-9][0-9 -]*[0-9][^0-9]$' | awk '{z=gsub(/0/,"0"); if (z < 6) print}' || true)
  [ -n "$hit" ] && report "$label" mobile
  hit=$(printf '%s\n' "$added" | grep -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' \
    | grep -viE '@(([a-z0-9-]+\.)*(example|test|invalid|localhost)|example\.(com|org|net|in)|aaaa\.aaa|[a-z]\.[a-z]{2}|the-finance-tracker-app\.vercel\.app)$' \
    | grep -viE '@[0-9]+(\.[0-9]+)*x?\.(png|jpe?g|webp|svg)$' || true)
  [ -n "$hit" ] && report "$label" email
  # A named personal field (as in a saved page's inline state or a hidden input) with a value that
  # looks real: a name in capitals, or digits. Made up: TEST USER, X/•/* masks, 00-led numbers.
  # Shapes: "key": "value", 'key': 'value', key = "value", and <input name="key" ... value="value">.
  hit=$( { printf '%s\n' "$added" | grep -oiE "[\"']?(cust(omer)?_?name|full_?name|account_?holder_?name|holder_?name|nominee_?name|father_?name|mother_?name|spouse_?name|mobile(_?no|_?number)?|phone(_?no|_?number)?|email_?id|pan(_?no|_?number)?|cif(_?id)?|customer_?id|uan(_?no)?|pran|acct_?no|account_?no|account_?number|bal(ance)?)[\"']?[[:space:]]*[:=][[:space:]]*[\"'][^\"']*[\"']" \
      | sed -E "s/^[^:=]*[:=][[:space:]]*[\"']//; s/[\"']$//";
    printf '%s\n' "$added" | grep -oiE "name=[\"'](cust(omer)?_?name|full_?name|account_?holder_?name|holder_?name|nominee_?name|father_?name|mother_?name|spouse_?name|mobile(_?no|_?number)?|phone(_?no|_?number)?|email_?id|pan(_?no|_?number)?|cif(_?id)?|customer_?id|uan(_?no)?|pran|acct_?no|account_?no|account_?number|bal(ance)?)[\"'][^>]*value=[\"'][^\"']*[\"']" \
      | sed -E "s/.*value=[\"']//; s/[\"']$//"; } \
    | grep -vE '^(TEST USER|User[0-9]*)?$' | grep -vE '^[Xx•*#0 -]+[0-9]{0,4}$' | grep -vE '^00' \
    | grep -E '^[A-Z]{2,}( [A-Z.]{1,})+$|[1-9][0-9]{3,}' || true)
  [ -n "$hit" ] && report "$label" personalField
  return 0
}

# Paths that only a real capture has.
for f in "${files[@]+"${files[@]}"}"; do
  if [[ $f =~ (^|/)__fixtures__/(.*/)?real(/|\.json$)|(^|/)real\.json$|-capture/|\.(har|mhtml?)$|(^|/)\.env ]]; then
    report "$f" "path from a real capture or an env file"
  fi
  if [ ${#words[@]} -gt 0 ] && printf '%s\n' "$f" | tr '/._-' '    ' | has_word; then
    report "(a file name)" "a private word"
  fi
done

checked=0
if [ "$mode" = all ]; then
  # Fast path: every text file in one stream, checked once in this shell. Only if it hits are the
  # files checked one at a time, to name them. Binaries are judged per file either way.
  stream=$(mktemp) || exit 2
  trap 'rm -f "$listing" "$stream"' EXIT
  text=()
  for f in "${files[@]+"${files[@]}"}"; do
    if [ ! -e "$f" ] && [ ! -L "$f" ]; then continue; fi
    checked=$((checked + 1))
    [ "$f" = scripts/staged-check.sh ] && continue
    if [ -L "$f" ]; then report "$f" "symbolic link (check by hand)"; continue; fi
    if is_binary "$f"; then allowed_binary "$f" || report "$f" "binary or image file (check by hand)"; continue; fi
    text+=("$f")
    { cat -- "$f"; echo; } >>"$stream" || { echo "could not read a file"; exit 2; }
  done
  before=$fail
  fail=0
  check_text "tree" <"$stream" >/dev/null
  if [ $fail -ne 0 ]; then
    for f in "${text[@]+"${text[@]}"}"; do check_text "$f" <"$f"; done
  fi
  [ $before -ne 0 ] && fail=1
  files_to_check=()
else
  files_to_check=("${files[@]+"${files[@]}"}")
fi
for f in "${files_to_check[@]+"${files_to_check[@]}"}"; do
  [ "$f" = scripts/staged-check.sh ] && { checked=$((checked + 1)); continue; } # holds its own patterns
  if [ "$mode" = all ] && [ ! -e "$f" ] && [ ! -L "$f" ]; then continue; fi # deleted, not yet committed
  if [ -L "$f" ]; then report "$f" "symbolic link (check by hand)"; checked=$((checked + 1)); continue; fi
  if is_binary "$f"; then
    allowed_binary "$f" || report "$f" "binary or image file (check by hand)"
  else
    check_text "$f" < <(added_of "$f")
  fi
  checked=$((checked + 1))
done

if [ -n "$message" ]; then
  check_text "commit message" < <(grep -vE '^#' "$message")
  LC_ALL=C grep -q '[^ -~]' "$message" && report "commit message" "not ASCII"
fi

if [ $fail -eq 0 ]; then echo "staged-check: 0 hits ($checked files)"; else echo "staged-check: FAILED (file and check names above; values not shown)"; fi
exit $fail
