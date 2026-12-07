param([Parameter(Mandatory)][string]$BuildStartedFile)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Release preparation requires the disposable GitHub-hosted Windows runner' }
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$started = [DateTimeOffset]::Parse((Get-Content -LiteralPath $BuildStartedFile -Raw).Trim())
$installer = Get-Item -LiteralPath "src-tauri/target/release/bundle/nsis/toolknit-desktop_${version}_x64-setup.exe"
$binary = Get-Item -LiteralPath 'src-tauri/target/release/toolknit-desktop.exe'
if ($installer.LastWriteTimeUtc -lt $started.UtcDateTime -or $binary.LastWriteTimeUtc -lt $started.UtcDateTime) { throw 'Installer and executable must both be produced by this release build' }
if ($binary.VersionInfo.ProductVersion -ne $version) { throw 'Current release binary version mismatch' }
if ($env:TOOLKNIT_UPGRADE_BASELINE_URL -notmatch '^https://[^/]+/' -or $env:TOOLKNIT_UPGRADE_BASELINE_SHA256 -notmatch '^[a-fA-F0-9]{64}$' -or $env:TOOLKNIT_UPGRADE_BASELINE_VERSION -notmatch '^\d+\.\d+\.\d+$') { throw 'Configure pinned TOOLKNIT_UPGRADE_BASELINE_URL, TOOLKNIT_UPGRADE_BASELINE_SHA256 and TOOLKNIT_UPGRADE_BASELINE_VERSION repository variables before release' }
if ([version]$env:TOOLKNIT_UPGRADE_BASELINE_VERSION -ge [version]$version) { throw 'Pinned upgrade baseline must be older than this release' }
$output = [IO.Path]::GetFullPath('tmp/test-runs/release-installer-acceptance')
$null = New-Item -ItemType Directory -Path $output -Force
$env:TEMP = $output; $env:TMP = $output
$baseline = Join-Path $output 'baseline-setup.exe'
Invoke-WebRequest -Uri $env:TOOLKNIT_UPGRADE_BASELINE_URL -OutFile $baseline -MaximumRetryCount 3 -RetryIntervalSec 5
if ((Get-FileHash -LiteralPath $baseline -Algorithm SHA256).Hash -ne $env:TOOLKNIT_UPGRADE_BASELINE_SHA256) { throw 'Downloaded baseline SHA256 does not match the pinned release baseline' }
$candidateHash = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
& node "$PSScriptRoot/verify-release-installer-payload.mjs" --installer $installer.FullName --build-binary $binary.FullName --output $output
if ($LASTEXITCODE -ne 0) { throw 'Current NSIS payload does not match this release build' }
$payload = Get-Content -LiteralPath (Join-Path $output 'payload.json') -Raw | ConvertFrom-Json
if ($payload.installerSha256 -ne $candidateHash) { throw 'Candidate installer changed during payload extraction' }
$binaryHash = $payload.candidateBinarySha256
[ordered]@{buildStarted=$started.ToString('o');candidatePath=$installer.FullName;candidateSha256=$candidateHash;buildBinarySha256=$payload.buildBinarySha256;candidateBinarySha256=$binaryHash;candidateVersion=$version;baselineUrl=$env:TOOLKNIT_UPGRADE_BASELINE_URL;baselineSha256=$env:TOOLKNIT_UPGRADE_BASELINE_SHA256;baselineVersion=$env:TOOLKNIT_UPGRADE_BASELINE_VERSION} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'inputs.json') -Encoding UTF8
& "$PSScriptRoot/qa-release-installer.ps1" -Environment github-hosted -CandidateInstaller $installer.FullName -CandidateSha256 $candidateHash -CandidateBinarySha256 $binaryHash -CandidateVersion $version -BaselineInstaller $baseline -BaselineSha256 $env:TOOLKNIT_UPGRADE_BASELINE_SHA256 -BaselineVersion $env:TOOLKNIT_UPGRADE_BASELINE_VERSION -Output $output
if (-not (Get-Content -LiteralPath (Join-Path $output 'report.json') -Raw | ConvertFrom-Json).passed) { throw 'Installer acceptance did not pass' }
"$candidateHash  $($installer.Name)" | Set-Content -LiteralPath "$($installer.FullName).sha256" -Encoding ascii
if ($env:GITHUB_OUTPUT) {
  "installer=toolknit-desktop/src-tauri/target/release/bundle/nsis/$($installer.Name)" | Add-Content -LiteralPath $env:GITHUB_OUTPUT
  "checksum=toolknit-desktop/src-tauri/target/release/bundle/nsis/$($installer.Name).sha256" | Add-Content -LiteralPath $env:GITHUB_OUTPUT
}
