param(
  [string]$ExtensionId = "enccdepkeemgbfeadahipbonajmmlicj"
)

$ErrorActionPreference = "Stop"
$HostDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$NodePath = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $NodePath) {
  $NodePath = "C:\Program Files\nodejs\node.exe"
}
if (-not (Test-Path $NodePath)) {
  throw "Node.js not found. Install Node.js first."
}

$CmdPath = Join-Path $HostDir "lazeyka_bridge.cmd"
$CmdContent = "@echo off`r`n`"$NodePath`" `"%~dp0lazeyka_bridge.js`" %*`r`n"
Set-Content -Path $CmdPath -Value $CmdContent -Encoding ASCII

$ManifestPath = Join-Path $HostDir "com.lazeyka.bridge.json"
$ManifestObj = @{
  name = "com.lazeyka.bridge"
  description = "LAZEYKA Chrome Extension Native VPN Core Bridge (xray / sing-box)"
  path = $CmdPath
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$ManifestJson = $ManifestObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($ManifestPath, $ManifestJson, (New-Object System.Text.UTF8Encoding $false))

$RegPaths = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.lazeyka.bridge",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.lazeyka.bridge",
  "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.lazeyka.bridge",
  "HKCU:\Software\Yandex\YandexBrowser\NativeMessagingHosts\com.lazeyka.bridge"
)
foreach ($rp in $RegPaths) {
  New-Item -Path $rp -Force | Out-Null
  Set-ItemProperty -Path $rp -Name "(Default)" -Value $ManifestPath
}

Write-Output "Registered Native Messaging Host com.lazeyka.bridge -> $ManifestPath (ExtensionId: $ExtensionId)"
