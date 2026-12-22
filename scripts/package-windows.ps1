# Run on Windows with Rust, Node, pnpm and tauri-cli 2 installed.
[CmdletBinding()]
param([switch]$BundleOnly, [switch]$KeepBuildCache)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
# Build in a private Cargo target. Never clean a shared target or an existing
# -BundleOnly input. Keep the installer and checksum outside the scratch tree.
$originalTarget = $env:CARGO_TARGET_DIR
$scratch = $null
Push-Location -LiteralPath $root
try {
    if (-not $BundleOnly -and -not $KeepBuildCache) {
        $parent = if ($originalTarget) { [IO.Path]::GetFullPath($originalTarget) } else { Join-Path $root 'target' }
        $leaf = 'keel-package-' + [guid]::NewGuid().ToString('N')
        $path = Join-Path $parent $leaf
        $scratch = (New-Item -ItemType Directory -Path $path -ErrorAction Stop).FullName
        $env:CARGO_TARGET_DIR = $scratch
    }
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
    foreach ($notice in 'LICENSE-CODEX-APACHE', 'LICENSE-OPENCODE-MIT', 'LICENSE-MODELS-DEV-MIT', 'LICENSE-ORCA-MIT', 'THIRD_PARTY_NOTICES.md') {
        $resources[(Join-Path $root $notice)] = "licenses/$notice"
    }
    $config = @{bundle = @{resources = $resources}} | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($configPath, $config)
    Set-Location -LiteralPath (Join-Path $root 'crates/app')
    cargo tauri bundle --ci --bundles nsis --features custom-protocol --config $configPath
    if ($LASTEXITCODE) { throw 'NSIS bundle failed' }
    $version = (Get-Content -LiteralPath 'tauri.conf.json' -Raw | ConvertFrom-Json).version
    $setup = Get-Item -LiteralPath (Join-Path $release "bundle/nsis/Keel_$($version)_x64-setup.exe")
    $hash = (Get-FileHash -LiteralPath $setup.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    [System.IO.File]::WriteAllText("$($setup.FullName).sha256", "$hash  $($setup.Name)" + [Environment]::NewLine)
    if ($scratch) {
        $out = Join-Path $parent 'release/bundle/nsis'
        [IO.Directory]::CreateDirectory($out) | Out-Null
        Copy-Item -LiteralPath $setup.FullName,"$($setup.FullName).sha256" -Destination $out -Force
        $setup = Get-Item -LiteralPath (Join-Path $out $setup.Name)
        if ((Get-FileHash -LiteralPath $setup.FullName -Algorithm SHA256).Hash -ne $hash) {
            throw 'Installer copy verification failed'
        }
    }
    Write-Output $setup.FullName
    Write-Output $hash
} finally {
    Pop-Location
    $env:CARGO_TARGET_DIR = $originalTarget
    if ($scratch -and (Test-Path -LiteralPath $scratch)) {
        $item = Get-Item -LiteralPath $scratch -Force
        if ($item.Name -ne $leaf -or $item.Parent.FullName -ne (Get-Item -LiteralPath $parent).FullName -or
            $item.FullName -ne $scratch -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            (Get-ChildItem -LiteralPath $scratch -Recurse -Force -Attributes ReparsePoint | Select-Object -First 1)) {
            throw "Unexpected build directory. Skipped cleanup of $scratch."
        }
        Remove-Item -LiteralPath $item.FullName -Force -Recurse
    }
}
