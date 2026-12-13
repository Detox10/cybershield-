$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir '..\..')
$CscPath = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $CscPath)) {
  throw "Built-in .NET Framework csc.exe not found at $CscPath"
}

$SrcFile = Join-Path $ScriptDir 'Program.cs'
$ManifestFile = Join-Path $ScriptDir 'app.manifest'
$BinDir = Join-Path $ScriptDir 'bin'
$OutExe = Join-Path $BinDir 'cs-input-helper.exe'
$OutDir = Join-Path $RepoRoot 'out'
$HashJsonFile = Join-Path $OutDir 'cs-input-helper.hash.json'

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$CompilerLine = (& $CscPath -version 2>&1 | Select-Object -First 1)
& $CscPath /nologo /optimize+ /platform:x64 /target:exe /win32manifest:"$ManifestFile" /out:"$OutExe" "$SrcFile"
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

if (-not (Test-Path $OutExe)) {
  throw "Expected binary missing at $OutExe"
}

$FileInfo = Get-Item $OutExe
$Sha256 = (Get-FileHash -Algorithm SHA256 -Path $OutExe).Hash.ToLowerInvariant()

$Meta = [ordered]@{
  filename  = 'cs-input-helper.exe'
  sha256    = $Sha256
  sizeBytes = [int64]$FileInfo.Length
  builtAt   = (Get-Date).ToUniversalTime().ToString('o')
  compiler  = [string]$CompilerLine
}

$Json = $Meta | ConvertTo-Json -Depth 3
[System.IO.File]::WriteAllText($HashJsonFile, $Json, [System.Text.UTF8Encoding]::new($false))

Write-Host "[build_input_helper] Built $OutExe ($($FileInfo.Length) bytes, sha256=$Sha256)"
Write-Host "[build_input_helper] Wrote $HashJsonFile"
