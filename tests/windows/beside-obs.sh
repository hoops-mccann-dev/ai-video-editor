#!/bin/bash
# The same take twice: alone, then beside OBS capturing the same screen.
set -u
B=$1; E=$2; T=$3
node tests/windows/long-recording.ts long "$B" "$E" 300 "$T-alone" || exit 1
mv windows-evidence/long.json windows-evidence/alone.json
choco install obs-studio -y --no-progress >/dev/null || exit 1
D="$APPDATA/obs-studio"; mkdir -p "$D/basic/profiles/Untitled" "$D/basic/scenes" windows-evidence
printf '[General]\nFirstRun=true\nEnableAutoUpdates=false\n[Basic]\nProfile=Untitled\nProfileDir=Untitled\nSceneCollection=Untitled\nSceneCollectionFile=Untitled\n' | tee "$D/global.ini" > "$D/user.ini"
printf '[General]\nName=Untitled\n[Output]\nMode=Simple\n[SimpleOutput]\nFilePath=%s\nRecQuality=Stream\nVBitrate=6000\nStreamEncoder=x264\n[Video]\nBaseCX=1920\nBaseCY=1080\nOutputCX=1920\nOutputCY=1080\nFPSCommon=30\n' "$(cygpath -m "$RUNNER_TEMP")" > "$D/basic/profiles/Untitled/basic.ini"
cat > "$D/basic/scenes/Untitled.json" <<'J'
{"name":"Untitled","current_scene":"Scene","current_program_scene":"Scene","scene_order":[{"name":"Scene"}],
"sources":[{"id":"monitor_capture","name":"Screen","settings":{"method":1,"monitor":0,"monitor_id":"DUMMY"},"enabled":true},
{"id":"scene","name":"Scene","settings":{"id_counter":1,"items":[{"name":"Screen","id":1,"visible":true,"pos":{"x":0,"y":0},"scale":{"x":1,"y":1}}]}}]}
J
(cd "/c/Program Files/obs-studio/bin/64bit" && ./obs64.exe --startrecording --minimize-to-tray --disable-updater --disable-shutdown-check --multi >/dev/null 2>&1 &)
sleep 25; tasklist | grep -i obs64 || echo "OBS is not running"
TAKE_BESIDE=obs node tests/windows/long-recording.ts long "$B" "$E" 300 "$T-obs"; code=$?
taskkill //F //IM obs64.exe; sleep 2
cp "$D"/logs/*.txt windows-evidence/ 2>/dev/null; ls -la "$RUNNER_TEMP"/*.m* 2>/dev/null | tee windows-evidence/obs-file.txt
exit $code
