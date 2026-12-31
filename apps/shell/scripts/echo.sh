#!/bin/bash
# Builds the Benny shell and works with it on the Echo. Run without arguments for the list.
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
app=com.benny.os
model=vosk-model-small-en-us-0.15
model_sum=30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498

# Homebrew's places on a Mac, the usual ones on Linux. Set either yourself to use another.
[[ -n ${JAVA_HOME:-} || ! -d /opt/homebrew/opt/openjdk@21 ]] || export JAVA_HOME=/opt/homebrew/opt/openjdk@21
for sdk in /opt/homebrew/share/android-commandlinetools "$HOME/Android/Sdk" "$HOME/Library/Android/sdk"; do
  [[ -n ${ANDROID_HOME:-} || ! -d $sdk ]] || export ANDROID_HOME=$sdk
done
PATH=$PATH:${ANDROID_HOME:-}/platform-tools
serial=${ECHO_SERIAL:-}
kind=release

echo_() { adb -s "$serial" "$@"; }
die() { echo "$*" >&2; exit 1; }

need_echo() {
  [[ -n $serial ]] || die "Say which Echo: export ECHO_SERIAL=<its address>:5555 (or its USB serial number, see 'adb devices')."
  [[ $serial == *:* ]] && adb connect "$serial" >/dev/null
  echo_ get-state >/dev/null 2>&1 || die "No Echo at $serial. Its Wi-Fi debugging turns off when it restarts: plug it in and run 'adb tcpip 5555'."
}

# Somebody listening to music comes first.
need_free() {
  if echo_ shell dumpsys media_session | grep -q 'PlaybackState {state=3' && [[ ${FORCE:-} != 1 ]]; then
    die "The Echo is playing something. Try later, or set FORCE=1."
  fi
}

front() { echo_ shell dumpsys activity activities | sed -n 's/.*ResumedActivity.* \([^ ]*\/[^ ]*\) .*/\1/p' | head -1; }

get_model() {
  [[ -f $here/.model/$model/am/final.mdl ]] && return
  echo "Getting the speech model (40 MB, once)"
  mkdir -p "$here/.model"
  curl -fL --progress-bar -o "$here/.model/$model.zip" "https://alphacephei.com/vosk/models/$model.zip"
  echo "$model_sum  $here/.model/$model.zip" | shasum -a 256 -c - >/dev/null || die "The speech model is not the expected file."
  unzip -q -d "$here/.model" "$here/.model/$model.zip"
  rm "$here/.model/$model.zip"
}

build() {
  get_model
  [[ -f $here/../face/dist/index.html ]] || echo "apps/face is not built, so Benny will be a placeholder."
  "$here/gradlew" -q -p "$here" ":app:assemble$(tr '[:lower:]' '[:upper:]' <<<"${kind:0:1}")${kind:1}"
  ls -lh "$here/app/build/outputs/apk/$kind/app-$kind.apk" | awk '{print $5, $NF}'
}

# The app's own process and the WebView process that draws the page.
pids() {
  echo_ shell "pidof $app; dumpsys activity services $app" |
    sed -nE 's/^([0-9]+)[[:space:]]*$/\1/p; s/.*app=ProcessRecord\{[^ ]+ ([0-9]+):com.android.webview:sandboxed.*/\1/p' | sort -un | tr '\n' ' '
}

perf() {
  local seconds=${1:-20} ps before after stats
  ps=$(pids)
  [[ $(front) == $app/* && -n $ps ]] || die "Benny is not on the screen. Run 'echo.sh run' first."
  local read="cat /proc/uptime; for p in $ps; do cat /proc/\$p/stat; done"
  echo_ shell "dumpsys gfxinfo $app reset >/dev/null"
  before=$(echo_ shell "$read")
  sleep "$seconds"
  after=$(echo_ shell "$read")
  stats=$(echo_ shell dumpsys gfxinfo $app)
  before=$before after=$after stats=$stats awk 'BEGIN {
    n = split(ENVIRON["before"], b, "\n"); split(ENVIRON["after"], a, "\n"); split(b[1], t0, " "); split(a[1], t1, " "); time = t1[1] - t0[1]
    for (i = 2; i <= n; i++) {
      name = a[i] ~ /benny/ ? "app" : "page"
      sub(/.*\) /, "", b[i]); sub(/.*\) /, "", a[i]); split(b[i], x, " "); split(a[i], y, " ")
      used = (y[12] + y[13] - x[12] - x[13]) / time; total += used
      printf "processor, %-5s %5.0f%% of one core\n", name ":", used
    }
    printf "processor, all:  %5.0f%% of one core, %.0f%% of all eight\n", total, total / 8
    m = split(ENVIRON["stats"], s, "\n")
    for (i = 1; i <= m; i++) {
      if (s[i] ~ /^Total frames rendered/) { split(s[i], f, ": "); printf "frames:          %5.1f a second over %.0f s\n", f[2] / time, time }
      if (s[i] ~ /^Janky frames:|^(50|90|99)th percentile/) print "  " s[i]
    }
  }'
  for p in $ps; do echo_ shell dumpsys meminfo "$p" | awk '/MEMINFO in pid/ {name = $6} /TOTAL( PSS)?:/ && !done {for (i = 1; i <= NF; i++) if ($i ~ /^[0-9]+$/) {printf "memory:          %5.0f MB  %s\n", $i / 1024, name; done = 1; break}}'; done
  echo_ shell cat /proc/meminfo | awk '/MemAvailable/ {printf "memory left:     %5.0f MB on the whole Echo\n", $2 / 1024}'
}

usage() {
  cat <<TEXT
usage: scripts/echo.sh [--debug] <command>

  build         build the app, with apps/face/dist inside if it exists
  install       put it on the Echo and allow it to use the microphone
  run           show it, over whatever is there now
  stop          close it, so what was there before comes back
  shot <file>   save a screenshot
  perf [secs]   frames per second, processor and memory (20 seconds)
  measure [secs] [--why] [--shot <file>]
                the same for idle and talking, with slow frames and time per frame (15 seconds each, needs bun);
                --why also draws him smaller, then not at all, to show what the limit is
  logs          follow its log
  test          unit tests, with speech made by this Mac's voices
  wakes <dir>   count wakes on the Echo over folders of 16 kHz WAV files (needs --debug install)

ECHO_SERIAL says which Echo: its address and port, or its USB serial number. FORCE=1 ignores that the Echo is playing something.
TEXT
}

[[ ${1:-} == --debug ]] && { kind=debug; shift; }
command=${1:-}
[[ $# -gt 0 ]] && shift
case $command in
  build) build ;;
  install)
    need_echo; need_free
    [[ -f $here/app/build/outputs/apk/$kind/app-$kind.apk ]] || build
    echo_ install -r "$here/app/build/outputs/apk/$kind/app-$kind.apk"
    # Restarting it matters when it is the home app: Android 11 brings the new version up by itself, but
    # goes on thinking it is in the background, and gives it silence instead of the microphone.
    echo_ shell "pm grant $app android.permission.RECORD_AUDIO; am force-stop $app" ;;
  run) need_echo; need_free; echo "was in front: $(front)"; echo_ shell am start -W -n $app/.MainActivity | grep -E 'Status|TotalTime|Error' ;;
  stop) need_echo; echo_ shell am force-stop $app; sleep 1; echo "now in front: $(front)" ;;
  shot) [[ -n ${1:-} ]] || die "usage: echo.sh shot <file>"; need_echo; echo_ exec-out screencap -p >"$1"; echo "$1" ;;
  perf) need_echo; perf "$@" ;;
  measure)
    need_echo
    [[ $(front) == $app/* ]] || { need_free; echo_ shell am start -W -n $app/.MainActivity >/dev/null; }
    bun "$here/scripts/measure.ts" "$serial" "$@" ;;
  logs) need_echo; echo_ logcat -v time -s BennyFace BennyEars AndroidRuntime chromium:E ;;
  test) get_model; BENNY_MODEL=$here/.model/$model "$here/gradlew" -p "$here" :ears:test :app:testReleaseUnitTest ;;
  wakes)
    [[ -d ${1:-} ]] || die "usage: echo.sh wakes <folder of folders of WAV files>"
    need_echo; need_free
    echo_ shell rm -rf /data/local/tmp/wakes
    echo_ push -q "$1" /data/local/tmp/wakes
    echo_ shell "chmod -R a+rX /data/local/tmp/wakes; am instrument -w -e folder /data/local/tmp/wakes $app/.CountWakes; rm -r /data/local/tmp/wakes" ;;
  *) usage; [[ -z $command ]] || exit 1 ;;
esac
