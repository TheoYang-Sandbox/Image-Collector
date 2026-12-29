[CmdletBinding(DefaultParameterSetName='Update')]
param(
    [Parameter(ParameterSetName='Update')][ValidateSet('development','stable')][string]$Channel,
    [Parameter(ParameterSetName='Update')][switch]$Adopt,
    [Parameter(ParameterSetName='Rollback')][switch]$Rollback
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Install.ps1')

function Get-CollectorBuild([string]$Name) {
    $gh = (Get-Command gh -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (!$gh) {
        if (!(Get-Command winget -ErrorAction SilentlyContinue) -or
            (Read-Host 'Private updates require GitHub CLI. Install with winget? [y/N]') -ne 'y') {
            throw 'Install GitHub CLI from https://cli.github.com/ and open Update.bat again.'
        }
        winget install --exact --id GitHub.cli --source winget
        $gh = Join-Path $env:ProgramFiles 'GitHub CLI\gh.exe'
        if (!(Test-Path -LiteralPath $gh)) { throw 'Finish GitHub CLI setup and run Update.bat again.' }
    }
    & { $ErrorActionPreference = "Continue"; & $gh auth status --hostname github.com *> $null }
    if ($LASTEXITCODE -ne 0) {
        & $gh auth login --hostname github.com --web --git-protocol https
        if ($LASTEXITCODE -ne 0) { throw 'GitHub login failed.' }
    }
    Write-Host "Checking $Name on GitHub..."
    $url = "repos/TheoYang-Sandbox/Image-Collector/contents/build.json?ref=build%2F$Name"
    $result = & $gh api --hostname github.com -H 'Accept: application/vnd.github.raw+json' $url
    if ($LASTEXITCODE -ne 0) {
        throw "Cannot read $Name. Check repository access and whether this channel has a build."
    }
    return ($result -join '') | ConvertFrom-Json
}

$homeDir = Join-Path $env:LOCALAPPDATA 'Page Image Collector'
[void][IO.Directory]::CreateDirectory($homeDir)
$lock = [IO.File]::Open((Join-Path $homeDir 'update.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $config = Join-Path $homeDir 'folder.txt'
    $path = Join-Path $homeDir 'Extension'
    if (Test-Path -LiteralPath $config) { $path = (Get-Content -LiteralPath $config -Raw).Trim() }
    if ($Adopt) {
        $inputPath = (Read-Host 'Paste the full path to your existing unpacked 2.x folder').Trim().Trim('"')
        $path = (Get-Item -LiteralPath $inputPath -Force).FullName
        Assert-Collector $path
    }

    if ($Rollback) {
        Restore-Collector $path
        Write-Host 'Restored the previous build and its channel.'
    } else {
        if (!(Test-Path -LiteralPath $path) -and (Test-Path -LiteralPath "$path.pic-previous")) {
            throw 'An interrupted update was found. Run Rollback.bat first.'
        }
        if (!$Channel) { $Channel = (Read-Receipt $path).channel }
        if (!$Channel) { $Channel = 'development' }
        $build = Get-CollectorBuild $Channel.ToLowerInvariant()
        $installed = Install-Collector $path $Channel.ToLowerInvariant() $build
        if ($Adopt) { Set-Content -LiteralPath $config -Value $path -Encoding UTF8 }
        if ($installed) { Write-Host "Installed $Channel build $($build.commit.Substring(0, 8))." }
        else { Write-Host "Already up to date on $Channel." }
    }
    Write-Host "Extension folder: $path"
    Write-Host 'In chrome://extensions use Developer mode > Load unpacked once.'
    Write-Host 'For updates, click Reload on Page Image Collector and refresh any open source pages.'
    Write-Host 'Keep the same folder and Chrome profile. Do not remove the extension.'
} finally { $lock.Dispose() }
