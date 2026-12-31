#!/bin/bash
# Jarvis detached updater — Phase 0 of the orchestrator plan.
#
# Usage: jarvis-update.sh [branch-or-sha]   (default: main)
#
# Pulls the requested ref in ~/repos/jarvis-ui, runs jarvis-home/setup.sh
# (which syncs ~/jarvis and restarts the telegram bot), and records the
# outcome in ~/jarvis/logs/update-result.json for the bot to report after
# restart. On failure it rolls back to the previous SHA and re-runs setup
# once, so a bad deploy does not leave the bot down.
#
# Designed to run detached (the bot spawns a copy from /tmp) because
# setup.sh restarts the bot and overwrites this script in ~/jarvis/scripts.

set -u

TARGET="${1:-main}"
REPO_DIR="${JARVIS_REPO_DIR:-$HOME/repos/jarvis-ui}"
JARVIS_DIR="${JARVIS_DIR:-$HOME/jarvis}"
LOG_DIR="$JARVIS_DIR/logs"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/update-$(date +%Y%m%d-%H%M%S).log"
RESULT_FILE="$LOG_DIR/update-result.json"
PREV_SHA_FILE="$LOG_DIR/update-prev-sha"
LOCK_FILE="$LOG_DIR/update.lock"

exec >>"$LOG_FILE" 2>&1
echo "=== jarvis-update $(date -Is) target=$TARGET repo=$REPO_DIR ==="

# Single updater at a time.
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "Another update is already running; aborting."
  exit 2
fi
echo $$ >"$LOG_DIR/update.pid"

# Repo may be owned by root (see jarvis-deploy alias); fall back to sudo.
git_cmd() {
  if git -C "$REPO_DIR" "$@" 2>/dev/null; then
    return 0
  fi
  sudo -n git -C "$REPO_DIR" "$@"
}

write_result() {
  # $1 status (success|failed|rolled-back)  $2 prev_sha  $3 new_sha  $4 message
  local tmp="$RESULT_FILE.tmp.$$"
  cat >"$tmp" <<EOF
{"status":"$1","target":"$TARGET","prev_sha":"$2","new_sha":"$3","message":"$4","log_file":"$LOG_FILE","finished_at":"$(date -Is)"}
EOF
  mv "$tmp" "$RESULT_FILE"
  cat >"$JARVIS_DIR/version.json.tmp.$$" <<EOF
{"sha":"$3","branch":"$TARGET","updated_at":"$(date -Is)"}
EOF
  mv "$JARVIS_DIR/version.json.tmp.$$" "$JARVIS_DIR/version.json"
}

PREV_SHA="$(git_cmd rev-parse HEAD || echo unknown)"
echo "Previous SHA: $PREV_SHA"
echo "$PREV_SHA" >"$PREV_SHA_FILE"

deploy_ref() {
  # $1 = ref to check out. Returns non-zero on any failure.
  local ref="$1"
  git_cmd fetch --all --prune || return 1
  # Branch names check out the branch; SHAs check out detached.
  if git_cmd rev-parse --verify --quiet "origin/$ref" >/dev/null; then
    git_cmd checkout "$ref" || return 1
    git_cmd pull --ff-only || return 1
  else
    git_cmd checkout "$ref" || return 1
  fi
  (cd "$REPO_DIR/jarvis-home" && bash setup.sh) || return 1
  return 0
}

if deploy_ref "$TARGET"; then
  NEW_SHA="$(git_cmd rev-parse HEAD || echo unknown)"
  echo "Update succeeded: $PREV_SHA -> $NEW_SHA"
  write_result "success" "$PREV_SHA" "$NEW_SHA" "Deployed $TARGET"
  exit 0
fi

echo "Update to $TARGET FAILED. Rolling back to $PREV_SHA ..."
if [ "$PREV_SHA" != "unknown" ] && deploy_ref "$PREV_SHA"; then
  echo "Rollback succeeded; running $PREV_SHA"
  write_result "rolled-back" "$PREV_SHA" "$PREV_SHA" "Update to $TARGET failed; rolled back"
  exit 1
fi

echo "Rollback also FAILED. Manual intervention needed (jarvis-deploy $PREV_SHA)."
write_result "failed" "$PREV_SHA" "unknown" "Update to $TARGET failed and rollback failed"
exit 1
