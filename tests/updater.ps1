$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../updater/Install.ps1')

function Expect-Failure([scriptblock]$Action, [string]$Pattern) {
    try { & $Action }
    catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        return
    }
    throw "Expected failure matching $Pattern"
}

$root = Join-Path ([IO.Path]::GetTempPath()) "collector test $([guid]::NewGuid())"
$path = Join-Path $root 'Extension'
$build = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../artifacts/channel/build.json') |
    ConvertFrom-Json
$channel = $build.channel
$other = if ($channel -eq 'stable') { 'development' } else { 'stable' }
try {
    $manual = Join-Path $root 'Manual'
    $directZip = Join-Path $PSScriptRoot '../artifacts/channel/Image-Collector.zip'
    [IO.Compression.ZipFile]::ExtractToDirectory($directZip, $manual)
    if (@(Get-ChildItem -Force -LiteralPath $manual).Count -ne 1) { throw 'Expected one extension folder' }
    $manual = Join-Path $manual 'Image-Collector'
    Assert-Collector $manual
    Remove-Item -LiteralPath (Join-Path $manual 'manifest.json')
    Expect-Failure { Install-Collector $manual $channel $build } 'incomplete build'
    if ((Get-CollectorChannel $path) -ne "development") { throw "Missing beta default" }
    if (!(Install-Collector $path $channel $build)) { throw 'First install failed' }
    $manifest = Join-Path $path 'manifest.json'
    Remove-Item -LiteralPath $manifest
    $scriptFile = Join-Path $path 'content.js'
    Add-Content -LiteralPath $scriptFile -Value '// Modified'
    Expect-Failure { Install-Collector $path $channel $build } 'incomplete build'
    if (Test-Path -LiteralPath $manifest) { throw 'Repaired a mismatched installation' }
    Copy-Item -LiteralPath (Join-Path $manual 'content.js') -Destination $scriptFile -Force
    [void](Install-Collector $path $channel $build)
    Assert-Collector $path
    if (Install-Collector $path $channel $build) { throw 'Unexpected reinstall' }
    if (Test-Path -LiteralPath "$path.pic-previous") { throw 'Unexpected backup' }
    Expect-Failure { Install-Collector $path $other $build } 'metadata'
    $bad = $build.PSObject.Copy()
    $bad.sha256 = '0' * 64
    Expect-Failure { Install-Collector $path $channel $bad } 'checksum'
    $unsafe = Join-Path $root 'unsafe.zip'
    $zip = [IO.Compression.ZipFile]::Open($unsafe, 'Create')
    [void]$zip.CreateEntry('../escape.txt')
    $zip.Dispose()
    $bad.zip = [Convert]::ToBase64String([IO.File]::ReadAllBytes($unsafe))
    $bad.sha256 = (Get-FileHash -LiteralPath $unsafe).Hash.ToLowerInvariant()
    Expect-Failure { Install-Collector $path $channel $bad } 'Invalid ZIP entry'
    if (Test-Path -LiteralPath (Join-Path $root 'escape.txt')) { throw 'Unsafe extraction' }

    $next = $build.PSObject.Copy()
    $next.channel = $other
    [void](Install-Collector $path $other $next)
    if ((Get-CollectorChannel $path) -ne $other) { throw 'Channel switch failed' }
    Restore-Collector $path
    if ((Read-Receipt $path).channel -ne $channel) { throw 'Rollback failed' }
    if ((Read-Receipt "$path.pic-previous").channel -ne $other) { throw 'Backup lost' }
    # Simulate failure of the second rename after moving the current installation.
    Expect-Failure { Switch-Collector $path (Join-Path $root 'missing') } '.'
    if ((Read-Receipt $path).channel -ne $channel -or
        (Read-Receipt "$path.pic-previous").channel -ne $other) { throw 'Failed swap lost files' }

    $extra = Join-Path $path 'user-data.txt'
    Set-Content -LiteralPath $extra -Value 'keep'
    Expect-Failure { Install-Collector $path $other $next } 'Unexpected item'
    if (!(Test-Path -LiteralPath $extra)) { throw 'User file lost' }
    Remove-Item -LiteralPath $extra
    Remove-Item -LiteralPath (Join-Path $path $receipt)
    [void](Install-Collector $path $channel $build)
    Restore-Collector $path
    Assert-Collector $path
    if (Read-Receipt $path) { throw 'Original unpacked beta not restored' }
    # Run the actual first-launch path on Windows without credentials or network access.
    if ($env:OS -eq 'Windows_NT') {
        $oldLocal = $env:LOCALAPPDATA
        $oldPath = $env:PATH
        try {
            $env:LOCALAPPDATA = $root
            $env:PATH = "$root;$oldPath"
            $build.channel = 'development'
            $build | ConvertTo-Json -Compress | Set-Content -Encoding Ascii (Join-Path $root 'build.json')
            @'
@echo off
if "%1"=="auth" exit /b 0
if not "%1"=="api" exit /b 1
type "%~dp0build.json"
'@ | Set-Content -Encoding Ascii (Join-Path $root 'gh.cmd')
            & (Join-Path $PSScriptRoot '../updater/Update.ps1')
            Assert-Collector (Join-Path $root 'Page Image Collector/Extension')
        } finally {
            $env:LOCALAPPDATA = $oldLocal
            $env:PATH = $oldPath
        }
    }
    Write-Host 'Collector updater tests passed.'
} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}
