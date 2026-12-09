param([string]$Toolchain)

$ErrorActionPreference = 'Stop'
$cargoArgs = @()
if ($Toolchain) {
    $cargoArgs += "+$Toolchain"
}

Write-Host "=== Running Rust ConPTY Terminal Compatibility Suite ==="
cargo @cargoArgs run -p engine-pty --example term_compat
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

Write-Host "`n=== Running Playwright Terminal UI & Clipboard E2E Suite ==="
node (Join-Path $PSScriptRoot "ui-e2e-compat.mjs")
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

Write-Host "`nTerminal compatibility suites passed."
