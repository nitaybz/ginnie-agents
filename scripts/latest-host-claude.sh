#!/usr/bin/env bash
# scripts/latest-host-claude.sh: keep this computer's own Claude Code on the version the agents already run.
#
# Ginnie Studio, and everything else on this computer that starts `claude`, uses ~/.local/bin/claude. Which
# models "opus" and "sonnet" mean is decided inside that program, so it has to move for them to move.
# scripts/latest-models.sh tests a new version for the agents first; this follows it:
#
#   1. the version = the one inside the Agent SDK pinned in docker/ (its claudeCodeVersion)
#   2. download it into a folder of its own, next to nothing that is in use
#   3. one real run on "opus": it must answer, on an Opus that is not older than today's
#   4. only then: put it beside the versions already here and point ~/.local/bin/claude at it, in one step
#
# Programs already running keep the version they started with. Never moves back to an older version.
# Going back: ln -sfn ~/.local/share/claude/versions/<old> ~/.local/bin/claude (the log names the old one).
#
# Cron (daily, after latest-models.sh): 20 5 * * * "<repo>/scripts/latest-host-claude.sh"
# Usage: latest-host-claude.sh [--check] (says what it would do and changes nothing)
# Exit: 0 nothing to do or moved, 1 failed (the program in use was not touched).
set -uo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PKG="@anthropic-ai/claude-agent-sdk"
STATE="${MODELS_STATE_DIR:-$HOME/.local/state/ginnie-agents/latest-models}"
LOG="$STATE/host.log"
LINK="${HOST_CLAUDE_LINK:-$HOME/.local/bin/claude}"
VERSIONS="${HOST_CLAUDE_VERSIONS:-$HOME/.local/share/claude/versions}"
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
mkdir -p "$STATE"
exec 9> "$STATE/host.lock"
flock -n 9 || exit 0

say() { echo "$(date -Is) $*" | tee -a "$LOG"; }
NEW=""
fail() {
  say "FAILED ${NEW:-?}: $*"
  if [ -n "${MODELS_FAIL_DIR:-}" ] && [ -d "$MODELS_FAIL_DIR" ] && [ -n "$NEW" ]; then
    local note="$MODELS_FAIL_DIR/latest-host-claude-$NEW.md"
    [ -e "$note" ] || printf '# Studio could not move to the newest Claude Code\n\nThe nightly update (`scripts/latest-host-claude.sh`) stopped at Claude Code %s: %s\n\nStudio keeps running on the version it had. Log: `%s`.\nFix what stopped it; the next night tries again by itself.\n' "$NEW" "$*" "$LOG" > "$note"
  fi
  exit 1
}
number() { grep -oE '[0-9]+\.[0-9]+\.[0-9]+' <<< "$1" | head -1; }
older() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -1)" = "$1" ]; }
# The runs below sign in as the agents do (the token in .env), in an empty settings folder: this computer's own
# sign-in can be expired, and that says nothing about the program.
TOKEN="$(grep -E '^CLAUDE_CODE_OAUTH_TOKEN=' "${HOST_CLAUDE_ENV:-$REPO/.env}" 2> /dev/null | head -1 | cut -d= -f2- | tr -d "\"'")"
# The model a real run on "opus" used, or nothing.
opus_of() {
  mkdir -p "$STATE/host-settings"
  (cd "$STATE" && CLAUDE_CODE_OAUTH_TOKEN="$TOKEN" CLAUDE_CONFIG_DIR="$STATE/host-settings" DISABLE_AUTOUPDATER=1 timeout 120 "$1" -p "Answer with the word ok" --model opus --output-format json < /dev/null 2>> "$LOG") | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { const r = JSON.parse(s); const m = Object.keys(r.modelUsage || {}).find((k) => /^claude-opus-/.test(k)); if (!r.is_error && r.result && m) console.log(m.replace(/\[.*$/, "").replace(/-\d{8}$/, "")); } catch {}
    });'
}

SDK="$(node -p "require('$REPO/docker/package.json').dependencies['$PKG']")" || { say "cannot read the pin"; exit 1; }
CUR="$(number "$("$LINK" --version 2>> "$LOG")")"
[ -n "$CUR" ] || fail "cannot read the version of $LINK"
NEW="$(number "${HOST_CLAUDE_TARGET:-$(npm view "$PKG@$SDK" claudeCodeVersion 2>> "$LOG")}")"
[ -n "$NEW" ] || fail "the SDK $SDK does not say which Claude Code it holds"
if ! older "$CUR" "$NEW"; then
  [ "${1:-}" = "--check" ] && echo "up to date: $CUR"
  exit 0
fi
if [ "${1:-}" = "--check" ]; then echo "would move $CUR to $NEW"; exit 0; fi
say "moving $CUR to $NEW"

BOX="$STATE/host-download"
rm -rf "$BOX" && mkdir -p "$BOX" || fail "a folder to download into"
env -u XDG_DATA_HOME -u XDG_BIN_HOME -u XDG_STATE_HOME -u XDG_CACHE_HOME -u CLAUDE_CONFIG_DIR HOME="$BOX" timeout 600 "$LINK" install "$NEW" >> "$LOG" 2>&1 || fail "the download"
GOT="$BOX/.local/share/claude/versions/$NEW"
[ -x "$GOT" ] && [ "$(number "$("$GOT" --version 2>> "$LOG")")" = "$NEW" ] || fail "the download is not version $NEW"

WAS="$(opus_of "$LINK")"
IS="$(opus_of "$GOT")"
[ -n "$IS" ] || fail "the real run on opus did not answer"
if [ -n "$WAS" ] && older "${IS#claude-opus-}" "${WAS#claude-opus-}"; then fail "opus went back from $WAS to $IS"; fi

mkdir -p "$VERSIONS" && cp "$GOT" "$VERSIONS/.$NEW.part" && chmod 755 "$VERSIONS/.$NEW.part" && mv -f "$VERSIONS/.$NEW.part" "$VERSIONS/$NEW" || fail "could not put it beside the other versions"
ln -sfn "$VERSIONS/$NEW" "$LINK.next" && mv -fT "$LINK.next" "$LINK" || fail "could not switch"
rm -rf "$BOX"
[ -z "${MODELS_FAIL_DIR:-}" ] || rm -f "$MODELS_FAIL_DIR/latest-host-claude-$NEW.md"
say "live: Claude Code $NEW (was $CUR), opus is $IS (was ${WAS:-unknown})"
