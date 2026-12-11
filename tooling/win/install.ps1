# Installs Melon for the current user: copies it to %LOCALAPPDATA%\Programs\Melon and adds a Start menu shortcut.
$ErrorActionPreference = "Stop"
$from = Join-Path $PSScriptRoot "Melon"
$to = Join-Path $env:LOCALAPPDATA "Programs\Melon"
if (-not (Test-Path (Join-Path $from "chrome.exe"))) { throw "Run this from the unzipped Melon folder." }
Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$to*" } | Stop-Process -Force
New-Item -ItemType Directory -Force $to | Out-Null
Copy-Item -Recurse -Force (Join-Path $from "*") $to
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath("Programs")) "Melon.lnk"))
$link.TargetPath = Join-Path $to "chrome.exe"
$link.WorkingDirectory = $to
$link.IconLocation = (Join-Path $to "chrome.exe") + ",0"
$link.Save()
# Windows' Default apps lists Melon (http, https and the web file types) once it is entered as a browser.
# (A scratch profile folder keeps that start apart from a Melon that is running.)
$scratch = Join-Path $env:TEMP ("melon-register-" + [guid]::NewGuid())
Start-Process -FilePath (Join-Path $to "chrome.exe") -ArgumentList "--melon-register-browser", "--no-first-run", "`"--user-data-dir=$scratch`"" -WindowStyle Hidden -Wait
Remove-Item -Recurse -Force $scratch -ErrorAction SilentlyContinue
Write-Host "Melon is installed. Find it in the Start menu."
