param(
    [switch]$SkipBuild,
    [int]$SoakSecs = 10,
    [int]$StartupRuns = 3,
    [string]$OutJson = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

if (-not $SkipBuild) {
    Write-Host "==> Building UI and release workspace..."
    pnpm --dir ui build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    $cargoCmd = "cargo"
    $toolchain = @()
    if (Get-Command rustup -ErrorAction SilentlyContinue) {
        $installed = & rustup toolchain list 2>$null | Out-String
        if ($installed -match "stable-x86_64-pc-windows-gnu" -and -not ($installed -match "Windows Kits")) {
            # Allow callers' PATH or default toolchain when msvc SDK isn't present
        }
    }
    cargo build --workspace --release
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    cargo build --release -p engine-core --example perf_bench
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$AppExe = Join-Path $RepoRoot "target\release\keel-app.exe"
$CliExe = Join-Path $RepoRoot "target\release\keel.exe"
$PerfExe = Join-Path $RepoRoot "target\release\examples\perf_bench.exe"

foreach ($bin in @($AppExe, $CliExe, $PerfExe)) {
    if (-not (Test-Path $bin)) {
        throw "Missing release binary: $bin (run without -SkipBuild or pass built toolchain PATH)"
    }
}

$appSize = (Get-Item $AppExe).Length
$cliSize = (Get-Item $CliExe).Length
Write-Host ("==> Binary sizes: keel-app.exe={0:N2} MiB ({1} B), keel.exe={2:N2} MiB ({3} B)" -f ($appSize / 1MB), $appSize, ($cliSize / 1MB), $cliSize)

$startupSamples = @()
$liveSnapshots = $null

function Invoke-CliJson {
    param([string[]]$CliArgs)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $raw = & $CliExe @CliArgs 2>$null
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($code -ne 0) { return $null }
    return ($raw | ConvertFrom-Json)
}

for ($run = 1; $run -le $StartupRuns; $run++) {
    $ep = "\\.\pipe\keel-bench-$([guid]::NewGuid().ToString('N').Substring(0,8))"
    $env:KEEL_IPC_ENDPOINT = $ep
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $proc = Start-Process -FilePath $AppExe -PassThru
    $hwndMs = $null
    $ipcMs = $null

    while ($sw.ElapsedMilliseconds -lt 15000) {
        $proc.Refresh()
        if ($null -eq $hwndMs -and $proc.MainWindowHandle -ne 0) {
            $hwndMs = [double]$sw.ElapsedMilliseconds
        }
        if ($null -eq $ipcMs) {
            $probe = Invoke-CliJson -CliArgs @("--endpoint", $ep, "status", "--json")
            if ($null -ne $probe) {
                $ipcMs = [double]$sw.ElapsedMilliseconds
            }
        }
        if ($null -ne $hwndMs -and $null -ne $ipcMs) { break }
        Start-Sleep -Milliseconds 10
    }

    Start-Sleep -Seconds 2
    $idleStatus = Invoke-CliJson -CliArgs @("--endpoint", $ep, "status", "--json")

    if ($run -eq $StartupRuns) {
        for ($i = 1; $i -le 4; $i++) {
            [void](Invoke-CliJson -CliArgs @("--endpoint", $ep, "agent", "launch", "default", "shell", "--json"))
        }
        Start-Sleep -Seconds 2
        $fourStatus = Invoke-CliJson -CliArgs @("--endpoint", $ep, "status", "--json")

        for ($i = 5; $i -le 8; $i++) {
            [void](Invoke-CliJson -CliArgs @("--endpoint", $ep, "agent", "launch", "default", "shell", "--json"))
        }
        Start-Sleep -Seconds 2
        $eightStatus = Invoke-CliJson -CliArgs @("--endpoint", $ep, "status", "--json")

        $liveSnapshots = [ordered]@{
            idle_0_terminals = $idleStatus.hud
            opened_4_shells  = $fourStatus.hud
            opened_8_shells  = $eightStatus.hud
        }
    }

    if ($proc -and -not $proc.HasExited) {
        $proc.CloseMainWindow() | Out-Null
        Start-Sleep -Milliseconds 350
        if (-not $proc.HasExited) { $proc.Kill() }
    }
    Start-Sleep -Milliseconds 350

    $startupSamples += [ordered]@{
        run           = $run
        hwnd_ms       = $hwndMs
        ipc_ready_ms  = $ipcMs
        idle_rust_rss = $idleStatus.hud.process_rss_bytes
        idle_tree_rss = $idleStatus.hud.total_tree_rss_bytes
    }
}

Remove-Item Env:KEEL_IPC_ENDPOINT -ErrorAction SilentlyContinue

Write-Host "==> Running engine latency, 100 MiB flood, and ${SoakSecs}s 8-terminal soak benchmark..."
$perfRaw = & $PerfExe --soak-secs $SoakSecs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$perf = $perfRaw | ConvertFrom-Json

$sortedHwnd = ($startupSamples | ForEach-Object { $_.hwnd_ms } | Sort-Object)
$sortedIpc = ($startupSamples | ForEach-Object { $_.ipc_ready_ms } | Sort-Object)
$mid = [int][math]::Floor($startupSamples.Count / 2)

$summary = [ordered]@{
    platform      = "windows"
    timestamp_utc = (Get-Date).ToUniversalTime().ToString("o")
    binaries      = [ordered]@{
        keel_app_bytes = $appSize
        keel_cli_bytes = $cliSize
    }
    startup = [ordered]@{
        runs                 = $startupSamples
        median_hwnd_ms       = $sortedHwnd[$mid]
        median_ipc_ready_ms  = $sortedIpc[$mid]
    }
    live_desktop  = $liveSnapshots
    engine_perf   = $perf
}

$jsonOut = $summary | ConvertTo-Json -Depth 6
Write-Host "==> Benchmark Results JSON:"
Write-Output $jsonOut

if ($OutJson) {
    $parent = Split-Path -Parent $OutJson
    if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Set-Content -Path $OutJson -Value $jsonOut -Encoding UTF8
}
