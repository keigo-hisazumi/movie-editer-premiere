# movie-editer の拡張パネルを Premiere Pro（Windows）に入れる。
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
# git pull で新しくしたら、もう一度実行して Premiere を起動し直す。
# 注意：serve の XML・字幕は Mac のパス（/Volumes/...）なので、Windows の Premiere からは開けない。
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $env:APPDATA 'Adobe\CEP\extensions\movie-editer'

if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item -Recurse -Force (Join-Path $here 'extension\*') $dest

# 署名していない拡張を読み込めるようにする（Premiere の版ごとに CSXS の番号が違うので、まとめて設定する）
foreach ($v in 9..15) {
  $key = "HKCU:\Software\Adobe\CSXS.$v"
  New-Item -Force -Path $key | Out-Null
  Set-ItemProperty -Path $key -Name PlayerDebugMode -Value '1'
}

Write-Host "入れました: $dest"
Write-Host 'Premiere Pro を起動し直し、ウィンドウ > エクステンション > movie-editer でパネルを開いてください。'
