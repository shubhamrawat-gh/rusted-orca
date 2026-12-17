# Run on Windows with Rust, Node, pnpm and tauri-cli 2 installed.
[CmdletBinding()]
param([switch]$BundleOnly)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
Push-Location -LiteralPath $root
try {
    if (-not $BundleOnly) {
        pnpm --dir ui build
        if ($LASTEXITCODE) { throw 'Frontend build failed' }
        cargo build --release --locked -p keel-app -p keel-cli --features keel-app/custom-protocol
        if ($LASTEXITCODE) { throw 'Rust release build failed' }
    }
    $metadata = cargo metadata --locked --no-deps --format-version 1 | ConvertFrom-Json
    if ($LASTEXITCODE) { throw 'Cannot locate Cargo build output' }
    $release = Join-Path $metadata.target_directory 'release'
    $cli = (Resolve-Path -LiteralPath (Join-Path $release 'keel.exe')).ProviderPath
    $configPath = Join-Path $release 'keel-bundle.json'
    $resources = @{}
    $resources[$cli] = 'bin/keel.exe'
    $config = @{bundle = @{resources = $resources}} | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($configPath, $config)
    Set-Location -LiteralPath (Join-Path $root 'crates/app')
    cargo tauri bundle --ci --bundles nsis --features custom-protocol --config $configPath
    if ($LASTEXITCODE) { throw 'NSIS bundle failed' }
    $version = (Get-Content -LiteralPath 'tauri.conf.json' -Raw | ConvertFrom-Json).version
    $setup = Get-Item -LiteralPath (Join-Path $release "bundle/nsis/Keel_$($version)_x64-setup.exe")
    $hash = (Get-FileHash -LiteralPath $setup.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    [System.IO.File]::WriteAllText("$($setup.FullName).sha256", "$hash  $($setup.Name)" + [Environment]::NewLine)
    Write-Output $setup.FullName
    Write-Output $hash
} finally {
    Pop-Location
}
