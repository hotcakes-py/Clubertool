$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$build = $PSScriptRoot
$stage = Join-Path $build 'app'
$zip = Join-Path $build 'payload.zip'
$exe = Join-Path $root 'dist\Clubertool.exe'
$ico = Join-Path $build 'logo.ico'
$buildInfo = Join-Path $build 'buildinfo.cs'
$launcher = Join-Path $build 'launcher.cs'

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) { throw 'No se encontró el compilador de .NET Framework (csc.exe).' }

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'No se encontró node.exe en el PATH.' }

$package = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version = $package.version

Write-Host 'Limpiando la carpeta de compilación…'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

Write-Host 'Copiando la aplicación…'
Copy-Item (Join-Path $root 'server.js') $stage
Copy-Item (Join-Path $root 'package.json') $stage
Copy-Item (Join-Path $root '.env.example') $stage
Copy-Item (Join-Path $root 'README.md') $stage
Copy-Item (Join-Path $root 'LICENCIAS.txt') $stage
Copy-Item (Join-Path $root 'public') $stage -Recurse
Copy-Item (Join-Path $root 'src') $stage -Recurse
Copy-Item $node (Join-Path $stage 'node.exe')

Write-Host 'Copiando el motor Tor…'
$torSource = Join-Path $root 'tools\tor'
$torTarget = Join-Path $stage 'tools\tor'
New-Item -ItemType Directory -Path (Join-Path $torTarget 'tor') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $torTarget 'data') -Force | Out-Null
Copy-Item (Join-Path $torSource 'tor\tor.exe') (Join-Path $torTarget 'tor\tor.exe')
foreach ($file in @('geoip', 'geoip6', 'torrc-defaults')) {
  $source = Join-Path $torSource "data\$file"
  if (Test-Path $source) { Copy-Item $source (Join-Path $torTarget "data\$file") }
}

Write-Host 'Comprimiendo el paquete interno…'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $zip) { Remove-Item $zip -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stage,
  $zip,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
$zipMb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "Paquete: $zipMb MB · SHA256 $hash"

Write-Host 'Generando el icono…'
Add-Type -AssemblyName System.Drawing
$image = [System.Drawing.Image]::FromFile((Join-Path $root 'public\logo.png'))
$bitmap = New-Object System.Drawing.Bitmap(256, 256)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$graphics.DrawImage($image, 0, 0, 256, 256)
$graphics.Dispose()
$iconHandle = $bitmap.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($iconHandle)
$iconStream = [System.IO.File]::Create($ico)
$icon.Save($iconStream)
$iconStream.Close()
$icon.Dispose()
$bitmap.Dispose()
$image.Dispose()

Write-Host 'Generando información de compilación…'
$buildInfoText = @"
using System.Reflection;

[assembly: AssemblyTitle("Clubertool")]
[assembly: AssemblyDescription("Escáner web sobre Tor con previsualización en memoria")]
[assembly: AssemblyProduct("Clubertool")]
[assembly: AssemblyCompany("Clubertool")]
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]

namespace Clubertool
{
    internal static class BuildInfo
    {
        public const string PayloadHash = "$hash";
        public const string AppVersion = "$version";
    }
}
"@
Set-Content -Path $buildInfo -Value $buildInfoText -Encoding UTF8

Write-Host 'Compilando Clubertool.exe…'
$dist = Split-Path -Parent $exe
if (-not (Test-Path $dist)) { New-Item -ItemType Directory -Path $dist | Out-Null }
if (Test-Path $exe) {
  try { Remove-Item $exe -Force }
  catch { throw 'No se pudo sobrescribir dist\Clubertool.exe. Cierra la aplicación si está abierta.' }
}

& $csc /nologo /target:winexe /optimize+ /platform:anycpu /codepage:65001 `
  "/win32icon:$ico" "/resource:$zip,payload.zip" "/out:$exe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll `
  /reference:System.IO.Compression.FileSystem.dll `
  $launcher $buildInfo

if ($LASTEXITCODE -ne 0) { throw "La compilación falló con el código $LASTEXITCODE." }

$exeMb = [math]::Round((Get-Item $exe).Length / 1MB, 1)
Write-Host ''
Write-Host "Listo: $exe ($exeMb MB)"
