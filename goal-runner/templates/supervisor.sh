#!/bin/bash
# Generalized goal supervisor (external singleton manager).
# Worker exit is transport evidence only; only probe_remaining() == 0 plus
# post_complete() sets GLOBAL_COMPLETE. Pause cleanly with: touch "$GOAL_DIR/PAUSE".
#
# Customize by editing the four hook functions below, or by pointing GOAL_CONFIG
# at a shell file that overrides them:
#   probe_remaining()  -> print non-negative integer remaining work (0 = done);
#                         return 0 on valid count, 2 on authority blocker, other on transient error.
#   run_worker()       -> run one idempotent, resumable chunk;
#                         return 0 on clean pass, 2 on authority blocker, other on transient error.
#   post_complete()    -> optional verification/proof step after probe == 0;
#                         return 0 on pass, 2 on authority blocker, other on transient error.
#   on_state_change()  -> optional reporter hook receiving: state note attempt.

set -u

GOAL_DIR="${GOAL_DIR:-./goal}"
PAUSE_FILE="${PAUSE_FILE:-$GOAL_DIR/PAUSE}"
LOCK_FILE="${LOCK_FILE:-$GOAL_DIR/lock}"
STATE_FILE="${STATE_FILE:-$GOAL_DIR/state.json}"
EVENTS_LOG="${EVENTS_LOG:-$GOAL_DIR/events.log}"
WORKER_LOG="${WORKER_LOG:-$GOAL_DIR/worker.log}"
ERR_LOG="${ERR_LOG:-$GOAL_DIR/err.log}"

MAX_ATTEMPTS="${MAX_ATTEMPTS:-60}"
BACKOFF_MIN="${BACKOFF_MIN:-20}"
BACKOFF_MAX="${BACKOFF_MAX:-600}"
INFLIGHT_PATTERN="${INFLIGHT_PATTERN:-}"
INFLIGHT_POLL_SECS="${INFLIGHT_POLL_SECS:-60}"
GOAL_CONFIG="${GOAL_CONFIG:-}"

mkdir -p "$GOAL_DIR"

# --- Lock (flock primary, atomic mkdir fallback when flock is unavailable) ---
LOCK_DIR=""
cleanup_lock() {
  if [ -n "$LOCK_DIR" ] && [ -d "$LOCK_DIR" ]; then
    rm -rf "$LOCK_DIR"
  fi
}

acquire_lock() {
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$LOCK_FILE"
    flock -n 9 || { echo "already running"; exit 0; }
    return 0
  fi

  LOCK_DIR="${LOCK_FILE}.d"
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" > "$LOCK_DIR/pid"
    trap cleanup_lock EXIT INT TERM
    return 0
  fi

  local old_pid=""
  [ -f "$LOCK_DIR/pid" ] && old_pid=$(cat "$LOCK_DIR/pid" 2>/dev/null || true)
  if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
    echo "already running (pid=$old_pid)"
    exit 0
  fi

  rm -rf "$LOCK_DIR"
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" > "$LOCK_DIR/pid"
    trap cleanup_lock EXIT INT TERM
    return 0
  fi

  echo "already running"
  exit 0
}

# --- Durable state and event logging ---
json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n' ' '
}

utc_now() {
  date -u +"%Y-%m-%dT%H:%M:%SZ"
}

write_state() {
  local st="$1"
  local note="$2"
  local ts esc_note tmp
  ts=$(utc_now)
  esc_note=$(json_escape "$note")
  tmp="${STATE_FILE}.tmp.$$"
  printf '{"state":"%s","at":"%s","note":"%s","attempt":%d,"pid":%d}\n' \
    "$st" "$ts" "$esc_note" "$attempt" "$$" > "$tmp"
  mv -f "$tmp" "$STATE_FILE"
  printf '%s %s attempt=%d %s\n' "$ts" "$st" "$attempt" "$note" >> "$EVENTS_LOG"
  on_state_change "$st" "$note" "$attempt"
}

sleep_backoff() {
  sleep "$backoff"
  if [ "$backoff" -lt "$BACKOFF_MAX" ]; then
    backoff=$((backoff * 2))
    [ "$backoff" -gt "$BACKOFF_MAX" ] && backoff="$BACKOFF_MAX"
  fi
}

# --- Hook functions (override here or in GOAL_CONFIG) ---
# Example: remote SSH rsync backup (replace paths for your goal):
#   SRC_DIR="/path/to/source-data"
#   DEST="/path/to/backup-target"
#   SSHO="ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o ConnectTimeout=20"
#   REMOTE_HOST="backup-host"
#   SRC=(data workflows memory projects config.json)
#   EXC=(--exclude='store.db*' --exclude='*.env' --exclude='.env*' --exclude='secrets/'
#        --exclude='*-secrets.json' --exclude='*.pem'
#        --exclude='*.key' --exclude='cookies*')

probe_remaining() {
  # Example rsync dry-run probe (returns remaining file count, fails closed if ssh/rsync fails):
  #   local out
  #   out=$(cd "$SRC_DIR" && rsync -ani "${EXC[@]}" -e "$SSHO" "${SRC[@]}" "$REMOTE_HOST:$DEST/data/" 2>>"$ERR_LOG") || return $?
  #   printf '%s\n' "$out" | awk '/^<f/{c++} END{print c+0}'
  #   return 0
  echo "probe_remaining() is not configured; set GOAL_CONFIG or edit supervisor.sh" >>"$ERR_LOG"
  return 2
}

run_worker() {
  # Example resumable rsync worker:
  #   (cd "$SRC_DIR" && rsync -a --partial --timeout=120 "${EXC[@]}" -e "$SSHO" "${SRC[@]}" "$REMOTE_HOST:$DEST/data/")
  echo "run_worker() is not configured; set GOAL_CONFIG or edit supervisor.sh" >>"$ERR_LOG"
  return 2
}

post_complete() {
  # Optional proof/verification step run after probe_remaining returns 0.
  # Example:
  #   $SSHO "$REMOTE_HOST" "cd \"$DEST\" && du -sk data" > "$GOAL_DIR/remote-du.txt" 2>>"$ERR_LOG"
  return 0
}

on_state_change() {
  # Optional reporter hook: on_state_change <STATE> <NOTE> <ATTEMPT>
  # Keep quiet runs silent; notify only on GLOBAL_COMPLETE or BLOCKED_AUTHORITY.
  local st="$1"
  local note="$2"
  local att="$3"
  case "$st" in
    GLOBAL_COMPLETE|BLOCKED_AUTHORITY)
      # Example: /path/to/notify.sh "$st" "$note" "$att"
      :
      ;;
  esac
}

wait_inflight() {
  [ -z "$INFLIGHT_PATTERN" ] && return 0
  while pgrep -f "$INFLIGHT_PATTERN" >/dev/null 2>&1; do
    if [ -f "$PAUSE_FILE" ]; then
      write_state EXPLICIT_PAUSE "pause marker present while waiting on in-flight worker"
      exit 0
    fi
    write_state READY_NEXT "waiting on in-flight worker ($INFLIGHT_PATTERN)"
    sleep "$INFLIGHT_POLL_SECS"
  done
}

# Load optional external hook overrides
if [ -n "$GOAL_CONFIG" ]; then
  # shellcheck disable=SC1090
  . "$GOAL_CONFIG"
fi

# --- Main supervisor loop ---
acquire_lock

attempt=0
backoff="$BACKOFF_MIN"

wait_inflight

while :; do
  if [ -f "$PAUSE_FILE" ]; then
    write_state EXPLICIT_PAUSE "pause marker present"
    exit 0
  fi

  left=$(probe_remaining)
  prc=$?
  if [ "$prc" -eq 2 ]; then
    write_state BLOCKED_AUTHORITY "probe reported authority/config blocker"
    exit 1
  fi
  if [ "$prc" -ne 0 ] || ! [[ "$left" =~ ^[0-9]+$ ]]; then
    write_state RETRY_TRANSIENT "probe failed (rc=$prc)"
    sleep_backoff
    continue
  fi

  if [ "$left" -eq 0 ]; then
    post_complete
    crc=$?
    if [ "$crc" -eq 0 ]; then
      write_state GLOBAL_COMPLETE "probe=0; post-check passed"
      exit 0
    elif [ "$crc" -eq 2 ]; then
      write_state BLOCKED_AUTHORITY "post-check reported authority blocker"
      exit 1
    else
      write_state RETRY_TRANSIENT "post-check failed (rc=$crc)"
      sleep_backoff
      continue
    fi
  fi

  if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
    write_state BLOCKED_AUTHORITY "reached max attempts ($MAX_ATTEMPTS) with $left remaining"
    exit 1
  fi

  if [ -f "$PAUSE_FILE" ]; then
    write_state EXPLICIT_PAUSE "pause marker present before worker launch"
    exit 0
  fi

  attempt=$((attempt + 1))
  write_state READY_NEXT "$left remaining; launching worker"

  run_worker >>"$WORKER_LOG" 2>&1
  wrc=$?
  if [ "$wrc" -eq 0 ]; then
    backoff="$BACKOFF_MIN"
  elif [ "$wrc" -eq 2 ]; then
    write_state BLOCKED_AUTHORITY "worker reported authority/approval blocker"
    exit 1
  else
    write_state RETRY_TRANSIENT "worker exit rc=$wrc"
    sleep_backoff
  fi
done
