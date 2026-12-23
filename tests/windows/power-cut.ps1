# What a take leaves behind when the program is killed and when the power goes.
# The take is written to a virtual disk. The disk is copied sector by sector
# while the take runs, so the copy holds only what had really reached the disk.
param([string]$Bin, [string]$Engine)
$ErrorActionPreference = 'Stop'
$node = (Get-Command node).Source
function Start-Take([string]$folder) {
  $p = Start-Process $node -ArgumentList 'tests/windows/long-recording.ts', 'cut', "`"$Bin`"", "`"$Engine`"", '600', "`"$folder`"" -PassThru -NoNewWindow -RedirectStandardOutput take.log
  for ($i = 0; $i -lt 90 -and -not (Select-String -Path take.log -Pattern RECORDING -Quiet); $i++) { Start-Sleep 1 }
  if ($p.HasExited) { throw 'the take did not start' }
  $p
}
function Stop-All { foreach ($n in 'ffplay', 'ffmpeg', 'urushi-engine') { Get-Process $n -EA 0 | Stop-Process -Force } }
$image = Join-Path $env:RUNNER_TEMP 'take.vhd'
"create vdisk file=`"$image`" maximum=700 type=fixed`nselect vdisk file=`"$image`"`nattach vdisk`ncreate partition primary`nformat fs=ntfs quick label=TAKE`nassign letter=T" | Set-Content dp.txt
diskpart /s dp.txt | Out-Null
$number = (Get-Partition -DriveLetter T).DiskNumber
$length = (Get-Disk -Number $number).Size

# 1. Power cut after 120 s.
$take = Start-Take 'T:\take'
Start-Sleep 120
$in = [IO.File]::Open("\\.\PhysicalDrive$number", 'Open', 'Read', 'ReadWrite')
$copy = Join-Path $env:RUNNER_TEMP 'cut.vhd'
$outFile = [IO.File]::Create($copy)
$clock = [Diagnostics.Stopwatch]::StartNew()
$buffer = [byte[]]::new(4MB); $left = $length
while ($left -gt 0) { $n = $in.Read($buffer, 0, [Math]::Min($buffer.Length, $left)); if ($n -le 0) { break }; $outFile.Write($buffer, 0, $n); $left -= $n }
"disk copied in $($clock.Elapsed.TotalSeconds) s, take running for 120 s"
$in.Close()

# 2. The app and everything it started are killed at once.
Stop-Process -Id $take.Id -Force; Stop-All; Start-Sleep 3
Copy-Item T:\take (Join-Path $env:RUNNER_TEMP 'killed') -Recurse
"select vdisk file=`"$image`"`ndetach vdisk" | Set-Content dp.txt; diskpart /s dp.txt | Out-Null
$all = [IO.File]::OpenRead($image); $all.Seek(-512, 'End') | Out-Null; $foot = [byte[]]::new(512); $all.Read($foot, 0, 512) | Out-Null; $all.Close()
$outFile.Write($foot, 0, 512); $outFile.Close()
Remove-Item $image
"select vdisk file=`"$copy`"`nattach vdisk" | Set-Content dp.txt; diskpart /s dp.txt
Start-Sleep 5
$letter = (Get-Volume | Where-Object FileSystemLabel -eq TAKE).DriveLetter
Get-ChildItem "${letter}:\take" | Format-Table Name, Length
Copy-Item "${letter}:\take" (Join-Path $env:RUNNER_TEMP 'cut') -Recurse
foreach ($what in 'cut', 'killed') {
  Get-ChildItem (Join-Path $env:RUNNER_TEMP $what) | Format-Table Name, Length
  $env:TAKE_BESIDE = $what
  & $node tests/windows/long-recording.ts recover $Bin $Engine 0 (Join-Path $env:RUNNER_TEMP $what)
  "$what recover exit $LASTEXITCODE"
}
