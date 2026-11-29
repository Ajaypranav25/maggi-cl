# Install maggi-cl on Windows from a prebuilt release binary (Windows PowerShell 5.1 or PowerShell 7).
#
#   irm https://raw.githubusercontent.com/Ajaypranav25/maggi-cl/main/install.ps1 | iex
#
# Options, as environment variables set before running it:
#   $env:MAGGI_CL_VERSION = "0.5.0"         install that release instead of the latest
#   $env:MAGGI_CL_BIN_DIR = "C:\tools\bin"  install there (default: %USERPROFILE%\.local\bin)
#   $env:MAGGI_CL_NO_SKILL = "1"            skip the Claude Code skill (~\.claude\skills\maggi-cl)
#   $env:MAGGI_CL_NO_PATH = "1"             leave the user PATH alone
#
# `irm | iex` runs this text in your own session, so everything happens inside one script
# block: its settings, variables and helper function disappear when it finishes. Only the
# installed files and (unless MAGGI_CL_NO_PATH=1) the user PATH entry remain.
& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  # Append $Dir to the user PATH unless an entry already resolves to it. The raw registry value is
  # read and written as REG_EXPAND_SZ so entries such as %USERPROFILE%\bin stay unexpanded
  # (round-tripping through [Environment]::GetEnvironmentVariable would expand them for good).
  function Add-MaggiClUserPath([string]$Dir, [string]$SubKey = "Environment", [switch]$NoBroadcast) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($SubKey)
    try {
      $raw = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      $want = $Dir.TrimEnd("\")
      foreach ($entry in ($raw -split ";")) {
        if ([Environment]::ExpandEnvironmentVariables($entry).TrimEnd("\") -eq $want) { return $false }
      }
      $key.SetValue("Path", (($raw.TrimEnd(";") + ";" + $Dir).TrimStart(";")), [Microsoft.Win32.RegistryValueKind]::ExpandString)
    } finally {
      $key.Close()
    }
    if (-not $NoBroadcast) {
      # Setting a user variable through .NET broadcasts WM_SETTINGCHANGE, so new terminals see PATH.
      [Environment]::SetEnvironmentVariable("MAGGI_CL_INSTALL_REFRESH", "1", "User")
      [Environment]::SetEnvironmentVariable("MAGGI_CL_INSTALL_REFRESH", $null, "User")
    }
    return $true
  }

  $repo = "Ajaypranav25/maggi-cl"
  $asset = "maggi-cl-windows-x64.zip"
  $version = "$env:MAGGI_CL_VERSION".TrimStart("v")
  $base = if ($version) { "https://github.com/$repo/releases/download/v$version" } else { "https://github.com/$repo/releases/latest/download" }
  $dir = if ($env:MAGGI_CL_BIN_DIR) { $env:MAGGI_CL_BIN_DIR } else { Join-Path $env:USERPROFILE ".local\bin" }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("maggi-cl-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $tmp | Out-Null

  try {
    Write-Host "maggi-cl: downloading $asset from github.com/$repo"
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile (Join-Path $tmp $asset)
    Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile (Join-Path $tmp "SHA256SUMS")
    $want = Get-Content (Join-Path $tmp "SHA256SUMS") |
      ForEach-Object { $f = $_ -split "\s+"; if ($f[1] -eq $asset -or $f[1] -eq "*$asset") { $f[0] } } |
      Select-Object -First 1
    $got = (Get-FileHash (Join-Path $tmp $asset) -Algorithm SHA256).Hash
    if (-not $want -or $want -ne $got.ToLowerInvariant()) { throw "checksum mismatch for $asset; not installing" }

    Expand-Archive -Path (Join-Path $tmp $asset) -DestinationPath $tmp -Force
    $new = Join-Path $tmp "maggi-cl.exe"
    # Prove the binary runs here before touching an existing install.
    $installed = & $new --version
    if ($LASTEXITCODE -ne 0) { throw "the downloaded maggi-cl.exe does not run on this machine; nothing was changed" }

    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $exe = Join-Path $dir "maggi-cl.exe"
    if (Test-Path $exe) {
      # A running maggi-cl.exe can be renamed but not overwritten; a stale .old may itself be in use.
      Remove-Item -Force "$exe.old" -ErrorAction SilentlyContinue
      $aside = if (Test-Path "$exe.old") { "$exe.old-" + [guid]::NewGuid().ToString("N") } else { "$exe.old" }
      Move-Item -Force $exe $aside
    }
    Move-Item -Force $new $exe
    Remove-Item -Force "$exe.old*" -ErrorAction SilentlyContinue
    Write-Host "maggi-cl: installed $installed at $exe"

    if ($env:MAGGI_CL_NO_SKILL -ne "1") {
      $claude = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $env:USERPROFILE ".claude" }
      $skills = Join-Path $claude "skills\maggi-cl"
      $tag = "v" + ($installed -split " ")[-1]
      try {
        New-Item -ItemType Directory -Force -Path $skills | Out-Null
        Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/$repo/$tag/skills/maggi-cl/SKILL.md" -OutFile (Join-Path $skills "SKILL.md")
        Write-Host "maggi-cl: installed the Claude Code skill at $skills\SKILL.md"
      } catch {
        Write-Host "maggi-cl: could not fetch the skill file; the CLI works without it"
      }
    }

    if ($env:MAGGI_CL_NO_PATH -ne "1" -and (Add-MaggiClUserPath $dir)) {
      $env:Path = "$env:Path;$dir"
      Write-Host "maggi-cl: added $dir to your user PATH; open a new terminal to pick it up"
    }
    Write-Host "next: run 'maggi-cl index', then 'maggi-cl brief' inside a repo you have used Claude Code in"
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
}
