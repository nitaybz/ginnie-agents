#!/usr/bin/env bash
# scripts/latest-models.sh: keep every agent on the newest Claude models.
#
# An agent whose config says "opus" (or "sonnet") runs the newest one that the Claude Agent SDK inside the
# image knows. So a new model reaches the agents only when that SDK moves. This moves it, at night, by itself:
#
#   1. find the newest SDK that has been public for at least SOAK_HOURS (default 24)
#   2. in a separate worktree: pin it, run all the listener tests, build the image as ginnie-agent:candidate
#   3. one real run per alias (docker/model-smoke.mjs): it must answer, use a tool, and be the right family
#   4. only then: push the pin to main, bring it into this checkout, and make the candidate the live image
#
# The image it replaces stays as ginnie-agent:before-models, so going back is
#   docker tag ginnie-agent:before-models ginnie-agent:latest
# Runs already going keep their image. The listener is not restarted.
#
# Cron (daily): 40 4 * * * "<repo>/scripts/latest-models.sh"
# Usage: latest-models.sh [--check] (says what it would do and changes nothing)
# Exit: 0 nothing to do or moved, 1 failed (the live image was not touched).
# On failure MODELS_FAIL_DIR (optional) gets one file per version, for whoever fixes the agents.
set -uo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PKG="@anthropic-ai/claude-agent-sdk"
IMAGE="${GINNIE_AGENT_IMAGE:-ginnie-agent}"
SOAK_HOURS="${SOAK_HOURS:-24}"
STATE="${MODELS_STATE_DIR:-$HOME/.local/state/ginnie-agents/latest-models}"
WT="$STATE/worktree"
LOG="$STATE/log"
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
mkdir -p "$STATE"

exec 9> "$STATE/lock"
flock -n 9 || exit 0

say() { echo "$(date -Is) $*" | tee -a "$LOG"; }
NEW=""
fail() {
  say "FAILED ${NEW:-?}: $*"
  if [ -n "${MODELS_FAIL_DIR:-}" ] && [ -d "$MODELS_FAIL_DIR" ] && [ -n "$NEW" ]; then
    local note="$MODELS_FAIL_DIR/latest-models-$NEW.md"
    [ -e "$note" ] || printf '# The agents could not move to the newest Claude models\n\nThe nightly update (`scripts/latest-models.sh`) stopped at %s %s: %s\n\nThe agents keep running on the version they had. Log: `%s`.\nFix what stopped it; the next night tries again by itself.\n' "$PKG" "$NEW" "$*" "$LOG" > "$note"
  fi
  exit 1
}

CUR="$(node -p "require('$REPO/docker/package.json').dependencies['$PKG']")" || { say "cannot read the pin"; exit 1; }
NEW="$(npm view "$PKG" time --json 2>> "$LOG" | node "$REPO/scripts/latest-models-pick.mjs" "$CUR" "$SOAK_HOURS")" || { NEW=""; fail "could not read the published versions"; }
if [ -z "$NEW" ]; then
  [ "${1:-}" = "--check" ] && echo "up to date: $CUR"
  exit 0
fi
if [ "${1:-}" = "--check" ]; then echo "would move $CUR to $NEW"; exit 0; fi
say "moving $CUR to $NEW"

git -C "$REPO" fetch -q origin main || fail "git fetch"
[ "$(git -C "$REPO" rev-parse HEAD)" = "$(git -C "$REPO" rev-parse origin/main)" ] || fail "this checkout is not at origin/main: something is merged and not deployed (or the other way round), deploy it first"

git -C "$REPO" worktree prune
if [ -d "$WT" ]; then
  git -C "$WT" checkout -q --force --detach origin/main || fail "worktree"
else
  git -C "$REPO" worktree add -q --detach "$WT" origin/main || fail "worktree"
fi
(cd "$WT/docker" && npm install --save-exact --no-audit --no-fund "$PKG@$NEW") >> "$LOG" 2>&1 || fail "npm install"
(cd "$WT/listener" && npm ci --no-audit --no-fund) >> "$LOG" 2>&1 || fail "npm ci in listener"
(cd "$WT/listener" && timeout 1200 npm test) > "$STATE/tests.log" 2>&1 || fail "the listener tests: $(grep -E '^ *not ok' "$STATE/tests.log" | head -3 | tr -s ' ' | tr '\n' ';')"
docker build -q -t "$IMAGE:candidate" -f "$WT/docker/Dockerfile" "$WT" >> "$LOG" 2>&1 || fail "docker build"

CLAUDE_CODE_OAUTH_TOKEN="$(grep -E '^CLAUDE_CODE_OAUTH_TOKEN=' "$REPO/.env" | head -1 | cut -d= -f2- | tr -d "\"'")"
export CLAUDE_CODE_OAUTH_TOKEN
RAN="$(timeout 300 docker run --rm -e CLAUDE_CODE_OAUTH_TOKEN -v "$WT/docker/model-smoke.mjs:/app/model-smoke.mjs:ro" --entrypoint node "$IMAGE:candidate" /app/model-smoke.mjs 2>> "$LOG")" || fail "the real run: $(echo "$RAN" | tail -1 | cut -c1-200)"

git -C "$WT" -c user.name="ginnie-agents" -c user.email="agents@localhost" commit -q -m "Claude Agent SDK $NEW (nightly: $RAN)" -- docker/package.json docker/package-lock.json || fail "commit"
git -C "$WT" push -q origin HEAD:main || fail "push"
git -C "$REPO" fetch -q origin main
git -C "$REPO" merge -q --ff-only origin/main >> "$LOG" 2>&1 || fail "could not bring the pin into this checkout; the live image was not touched"
(cd "$REPO/docker" && npm ci --omit=dev --no-audit --no-fund) >> "$LOG" 2>&1 || say "note: npm ci in docker/ failed (only the tests use that folder)"
docker tag "$IMAGE:latest" "$IMAGE:before-models" || fail "could not keep the old image"
docker tag "$IMAGE:candidate" "$IMAGE:latest" || fail "could not switch the image"
say "live: SDK $NEW, $RAN"
