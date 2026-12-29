# Compatible with Windows PowerShell 5.1. Only the expected flat extension files are installed.
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$required = @('manifest.json', 'content.js', 'background.js', 'library.js', 'library.html',
    'library.css', 'NOTICE.txt', 'icon16.png', 'icon48.png', 'icon128.png')
$receipt = 'collector-build.json'

function Assert-Collector([string]$Path, [switch]$AllowMissingManifest) {
    $root = Get-Item -LiteralPath $Path -Force
    if (!$root.PSIsContainer -or $root.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Expected an ordinary extension folder at $Path"
    }
    $files = @(Get-ChildItem -Force -LiteralPath $Path)
    foreach ($file in $files) {
        if ($file.PSIsContainer -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint -or
            ($file.Name -cnotin $required -and $file.Name -cne $receipt) -or !$file.Length) {
            throw "Unexpected item in extension folder. Check $($file.FullName)"
        }
    }
    $missing = $AllowMissingManifest -and 'manifest.json' -cnotin $files.Name
    foreach ($name in $required) {
        if ($missing -and $name -eq 'manifest.json') { continue }
        if ($name -cnotin $files.Name) { throw "Missing $name in $Path" }
    }
    if ($missing) { return }
    $manifest = Get-Content -LiteralPath (Join-Path $Path 'manifest.json') -Raw | ConvertFrom-Json
    if ($manifest.name -cne 'Page Image Collector' -or $manifest.manifest_version -ne 3 -or
        $manifest.version -notmatch '^2\.' -or $manifest.key -or
        $manifest.background.service_worker -cne 'background.js') {
        throw "Expected a Page Image Collector 2.x build at $Path"
    }
}

function Read-Receipt([string]$Path) {
    $info = Join-Path $Path $receipt
    if (Test-Path -LiteralPath $info) {
        $record = Get-Content -LiteralPath $info -Raw | ConvertFrom-Json
        if ($record.channel -cnotin @('stable','development')) { throw "Unknown channel in $info" }
        return $record
    }
}

function Get-CollectorChannel([string]$Path) {
    $current = Read-Receipt $Path
    if ($current) { return $current.channel }
    return "development"
}

function Expand-Collector($Build, [string]$Stage) {
    $data = [Convert]::FromBase64String($Build.zip)
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $actual = [BitConverter]::ToString($hash.ComputeHash($data)).Replace('-', '') }
    finally { $hash.Dispose() }
    if ($actual -ne $Build.sha256) { throw 'Build checksum mismatch.' }
    $stream = [IO.MemoryStream]::new($data)
    try {
        $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Read)
        try {
            foreach ($entry in $archive.Entries) {
                if ($entry.FullName -cnotin $required -or $entry.Length -gt 8MB) {
                    throw "Invalid ZIP entry $($entry.FullName)"
                }
                # ExtractToFile refuses duplicate entries. Never use paths from the archive unchecked.
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $Stage $entry.FullName))
            }
        } finally { $archive.Dispose() }
    } finally { $stream.Dispose() }
    Assert-Collector $Stage
    $Build | Select-Object channel,commit,sha256 | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $Stage $receipt) -Encoding UTF8
}

function Switch-Collector([string]$Path, [string]$Stage) {
    if (!(Test-Path -LiteralPath $Path)) {
        [IO.Directory]::Move($Stage, $Path)
        return
    }
    Assert-Collector $Path
    $previous = "$Path.pic-previous"
    $old = "$Path.pic-old-$([guid]::NewGuid())"
    $rotate = Test-Path -LiteralPath $previous
    if ($rotate) {
        Assert-Collector $previous
        [IO.Directory]::Move($previous, $old)
    }
    try {
        [IO.Directory]::Move($Path, $previous)
        try { [IO.Directory]::Move($Stage, $Path) }
        catch {
            [IO.Directory]::Move($previous, $Path)
            throw
        }
    } catch {
        if ($rotate) { [IO.Directory]::Move($old, $previous) }
        throw
    }
    if ($rotate) { Remove-Item -Recurse -Force -LiteralPath $old -ErrorAction Continue }
}

function Restore-Collector([string]$Path) {
    $previous = "$Path.pic-previous"
    Assert-Collector $previous
    $stage = "$Path.pic-restore-$([guid]::NewGuid())"
    [IO.Directory]::Move($previous, $stage)
    try { Switch-Collector $Path $stage }
    catch {
        [IO.Directory]::Move($stage, $previous)
        throw
    }
}

function Install-Collector([string]$Path, [string]$Channel, $Build) {
    if ($Channel -cnotin @('stable','development') -or $Build.channel -cne $Channel -or
        $Build.commit -cnotmatch '^[0-9a-f]{40}$' -or $Build.sha256 -cnotmatch '^[0-9a-f]{64}$') {
        throw 'Unexpected channel or build metadata.'
    }
    $stage = "$Path.pic-stage-$([guid]::NewGuid())"
    [void][IO.Directory]::CreateDirectory($stage)
    try {
        Expand-Collector $Build $stage
        if (Test-Path -LiteralPath $Path) {
            Assert-Collector $Path -AllowMissingManifest
            $current = Read-Receipt $Path
            $manifest = Join-Path $Path 'manifest.json'
            $missing = !(Test-Path -LiteralPath $manifest)
            if ($current.sha256 -eq $Build.sha256) {
                $changed = $required | Where-Object {
                    if ($missing -and $_ -eq 'manifest.json') { return $false }
                    (Get-FileHash -LiteralPath (Join-Path $Path $_)).Hash -ne
                        (Get-FileHash -LiteralPath (Join-Path $stage $_)).Hash
                }
                # Only repair a managed copy when every remaining file matches this build.
                if (!$changed -and $missing) {
                    [IO.File]::Copy((Join-Path $stage 'manifest.json'), $manifest)
                    Assert-Collector $Path
                    Write-Host 'Restored missing manifest.json.'
                    $missing = $false
                }
                if (!$changed -and $current.channel -eq $Channel) { return $false }
            }
            if ($missing) {
                throw "Cannot verify the incomplete build in $Path. Extract the full Image-Collector.zip into the original extension folder."
            }
        }
        Switch-Collector $Path $stage
        return $true
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -Recurse -Force -LiteralPath $stage }
    }
}
