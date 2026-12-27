#!/bin/bash
# Runs Blender (or any heavy job) only when the machine has room, one at a time, and stops it before the machine gets into trouble.
#
#   scripts/render-guard.sh room            is there room now? prints why not. exit 0 yes, 1 no
#   scripts/render-guard.sh run CMD ...     waits for room, then runs CMD gently. exit 75: stopped to protect the machine, run it again later
#
# Let the job skip frames that already exist (Blender: scene.render.use_overwrite = False), then stopping loses one frame at most.
# START_MB and KEEP_MB: free memory needed to start, and below which the job is stopped. WAIT: longest wait for room, in seconds.
# CAP_MB: the most memory the job may use.
set -u
LOCK="${TMPDIR:-/tmp}/benny-render.lock"; WAIT="${WAIT:-60}"; CAP_MB="${CAP_MB:-6000}"
if [ "$(uname)" = Darwin ]; then
  START_MB="${START_MB:-6000}"; KEEP_MB="${KEEP_MB:-2500}"
  free_mb() { echo $(( $(sysctl -n hw.memsize) / 1048576 * $(sysctl -n kern.memorystatus_level) / 100 )); }
  busy() { return 1; }   # one person's Mac: low priority is enough
  disk_mb() { df -m "$PWD" | awk 'NR==2{print $4}'; }
else
  START_MB="${START_MB:-9000}"; KEEP_MB="${KEEP_MB:-4000}"
  free_mb() { awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo; }
  # Others are already waiting for the processors more than 40 % of the time.
  busy() { awk '/some/{split($3,a,"=");exit !(a[2]>40)}' /proc/pressure/cpu; }
  disk_mb() { df -m "$PWD" | awk 'NR==2{print $4}'; }
fi
room() {
  local f; f=$(free_mb)
  [ "$f" -ge "$START_MB" ] || { echo "no room: ${f} MB memory free, needs ${START_MB}"; return 1; }
  [ "$(disk_mb)" -ge 10000 ] || { echo "no room: less than 10 GB disk free"; return 1; }
  if busy; then echo "no room: others are already waiting for the processors"; return 1; fi
  echo "room: ${f} MB memory free"
}
tree() { local c; echo "$1"; for c in $(pgrep -P "$1"); do tree "$c"; done; }
used_mb() { ps -o rss= -p "$(tree "$1" | paste -sd, -)" 2>/dev/null | awk '{s+=$1}END{print int(s/1024)}'; }
# Stops it at once first, so it cannot go on filling the memory while it is being ended.
end() { local p; p=$(tree "$1"); kill -STOP $p 2>/dev/null; kill $p 2>/dev/null; kill -CONT $p 2>/dev/null; sleep 1; kill -9 $p 2>/dev/null; }

case "${1:-}" in
  room) room; exit ;;
  run) shift; [ $# -gt 0 ] || { echo "nothing to run"; exit 2; } ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac

since=$SECONDS
while :; do
  # A lock left by a job that is gone does not count.
  if [ -f "$LOCK/pid" ] && ! kill -0 "$(cat "$LOCK/pid")" 2>/dev/null; then rm -rf "$LOCK"; fi
  why="another render is running"
  if mkdir "$LOCK" 2>/dev/null; then
    echo $$ > "$LOCK/pid"
    why=$(room) && break
    rm -rf "$LOCK"
  fi
  [ $((SECONDS - since)) -lt "$WAIT" ] || { echo "$why"; exit 75; }
  sleep 3
done
trap 'rm -rf "$LOCK"' EXIT
nice -n 19 "$@" & job=$!
trap 'end $job; exit 130' INT TERM
peak=0
while kill -0 $job 2>/dev/null; do
  f=$(free_mb); u=$(used_mb $job); [ "${u:-0}" -gt $peak ] && peak=$u
  if [ "$f" -lt "$KEEP_MB" ]; then echo "stopped: only ${f} MB memory left on this machine"; end $job; exit 75; fi
  if [ "${u:-0}" -gt "$CAP_MB" ]; then echo "stopped: the job used ${u} MB, more than its ${CAP_MB}"; end $job; exit 75; fi
  sleep 0.25   # a mistake can fill gigabytes in a second
done
wait $job; code=$?; echo "done: peak ${peak} MB"; exit $code
