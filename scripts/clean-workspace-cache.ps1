# Preview by default. Pass -Apply to delete eligible Cargo caches.
[CmdletBinding()]
param([switch]$Apply)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$target = Join-Path $root 'target'
$log = Join-Path $root 'cache-cleanup.log'
$free = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($root)).AvailableFreeSpace
$days = if ($free -lt 20GB) { 2 } else { 14 }
$cutoff = [DateTime]::UtcNow.AddDays(-$days)
$report = [Collections.Generic.List[string]]::new()

function Assert-PlainItem($item, [bool]$directory) {
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.PSIsContainer -ne $directory) {
        throw "Unexpected type or link at '$($item.FullName)'."
    }
}

function Invoke-Cleanup {
    if (-not (Test-Path -LiteralPath $target)) { return }
    Assert-PlainItem (Get-Item -LiteralPath $target -Force) $true
    foreach ($name in @('debug', 'tmp')) {
        $pending = ".keel-cleanup-$name"
        foreach ($candidate in @($pending, $name)) {
            $path = Join-Path $target $candidate
            if (-not (Test-Path -LiteralPath $path)) { continue }
            $item = Get-Item -LiteralPath $path -Force
            Assert-PlainItem $item $true
            if ($item.FullName -ne $path -or $item.Parent.FullName -ne $target) {
                throw "Unexpected cache path '$($item.FullName)'."
            }
            $relative = "target/$candidate"
            $tracked = & git -C $root ls-files -- $relative
            if ($LASTEXITCODE -ne 0 -or $tracked) { throw "Could not confirm $relative is untracked." }
            & git -C $root check-ignore --quiet -- $relative
            if ($LASTEXITCODE -ne 0) { throw "Could not confirm $relative is ignored." }

            $newest = $item.LastWriteTimeUtc
            $bytes = [long]0
            $hasLink = $false
            Get-ChildItem -LiteralPath $path -Recurse -Force | ForEach-Object {
                if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { $hasLink = $true }
                if ($_.LastWriteTimeUtc -gt $newest) { $newest = $_.LastWriteTimeUtc }
                if (-not $_.PSIsContainer) { $bytes += $_.Length }
            }
            if ($hasLink) {
                $report.Add("Skipped $relative because it contains a link.")
                continue
            }
            if ($candidate -eq $name -and $newest -ge $cutoff) {
                $report.Add("Kept $relative because it is newer than $days days.")
                continue
            }
            $running = Get-Process -Name cargo,rustc,clippy-driver,rustdoc -ErrorAction SilentlyContinue
            if ($running) {
                $report.Add("Skipped $relative because a Rust build is active.")
                continue
            }
            $size = '{0:N2} GiB' -f ($bytes / 1GB)
            if (-not $Apply) {
                $report.Add("Would remove $relative ($size of files).")
                continue
            }
            if ($candidate -eq $name) {
                # Move old files aside so new Cargo activity can use the original path.
                $quarantine = Join-Path $target $pending
                if (Test-Path -LiteralPath $quarantine) { throw "Cleanup already pending for $name." }
                Move-Item -LiteralPath $path -Destination $quarantine
                $path = $quarantine
            }
            Remove-Item -LiteralPath $path -Recurse -Force
            $report.Add("Removed $relative ($size of files).")
        }
    }
}

try {
    $report.Add("$([DateTimeOffset]::Now.ToString('o')) | Apply=$Apply | Retention=$days days")
    Assert-PlainItem (Get-Item -LiteralPath $root -Force) $true
    Invoke-Cleanup
    if ($report.Count -eq 1) { $report.Add('No matching caches found.') }
} catch {
    $report.Add($_.Exception.Message)
    throw
} finally {
    if ($Apply) {
        $existing = Get-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue
        if ($existing) { Assert-PlainItem $existing $false }
        $report | Set-Content -LiteralPath $log -Encoding UTF8
    }
    $report | Write-Output
}
