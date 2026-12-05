$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Manifest = Get-Content (Join-Path $Root "manifest.json") -Raw | ConvertFrom-Json
$Version = $Manifest.version

$DistDir = Join-Path $Root "dist"
New-Item -ItemType Directory -Path $DistDir -Force | Out-Null
$ZipPath = Join-Path $DistDir "lazeyka-v$Version-cws.zip"

if (Test-Path $ZipPath) {
  Remove-Item $ZipPath -Force
}

$IncludeRelPaths = @(
  "manifest.json",
  "background.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "dashboard.html",
  "dashboard.css",
  "dashboard.js",
  "icons\icon-16.png",
  "icons\icon-32.png",
  "icons\icon-48.png",
  "icons\icon-128.png",
  "shared\defaults.js",
  "shared\pac.js",
  "styles\liquid-glass.css"
)

$Zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($rel in $IncludeRelPaths) {
    $src = Join-Path $Root $rel
    if (-not (Test-Path $src)) {
      throw "Missing required extension file: $src"
    }
    $entryName = $rel.Replace("\", "/")
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $Zip,
      $src,
      $entryName,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  $Zip.Dispose()
}

$SizeKB = [math]::Round((Get-Item $ZipPath).Length / 1KB, 1)
Write-Output "Created CWS package: $ZipPath ($SizeKB KB)"
