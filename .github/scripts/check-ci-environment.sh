#!/usr/bin/env bash
# Refuses to go on unless the GitHub environment named in $1 admits only the
# branches main and develop (Settings > Environments > Deployment branches and
# tags > Selected branches and tags). That rule is what keeps the environment's
# secrets from any other branch, so a job that is about to use them checks it
# first and fails closed if it is missing, wider, or cannot be read.
#
# Needs GH_TOKEN (the job's github.token, with actions: read) and
# GITHUB_REPOSITORY. Uses curl and jq. Prints no secret.
set -euo pipefail

env_name=${1:?usage: check-ci-environment.sh ENVIRONMENT}
api=${GITHUB_API_URL:-https://api.github.com}/repos/${GITHUB_REPOSITORY:?}/environments/${env_name}

fail() {
  echo "::error::Environment ${env_name}: $* (docs/android-release.md, \"Setting up the sign-in values\")"
  exit 1
}

get() {
  curl -fsS --retry 3 --retry-all-errors --max-time 30 \
    -H "Authorization: Bearer ${GH_TOKEN:?}" \
    -H 'Accept: application/vnd.github+json' \
    -H 'X-GitHub-Api-Version: 2022-11-28' "$1"
}

envjson=$(get "$api") || fail "could not read its settings"
custom=$(jq -r '.deployment_branch_policy.custom_branch_policies // false' <<<"$envjson") \
  || fail "its settings are not JSON"
[ "$custom" = true ] || fail "deployment branches are not limited to selected branches"

policies=$(get "$api/deployment-branch-policies?per_page=100") || fail "could not read its deployment branch rules"
rules=$(jq -r '.branch_policies[] | "\(.type // "branch") \(.name)"' <<<"$policies" | sort) \
  || fail "its deployment branch rules are not JSON"
[ -n "$rules" ] || fail "it has no deployment branch rule"
while IFS= read -r rule; do
  case "$rule" in
    'branch main'|'branch develop') ;;
    *) fail "it admits \"$rule\", not only the branches main and develop" ;;
  esac
done <<<"$rules"
echo "environment ${env_name}: deployment branches limited to: $(tr '\n' ' ' <<<"$rules")"
