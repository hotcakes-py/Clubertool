$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$build = $PSScriptRoot
$stage = Join-Path $build 'runtime'
$zip = Join-Path $build 'clubertool.dat'
$exe = Join-Path $root 'dist\Clubertool.exe'
$ico = Join-Path $build 'logo.ico'
$buildInfo = Join-Path $build 'buildinfo.cs'
$launcher = Join-Path $build 'launcher.cs'

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) { throw 'No se encontrÃ³ el compilador de .NET Framework (csc.exe).' }

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'No se encontrÃ³ node.exe en el PATH.' }

$package = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version = $package.version

Write-Host 'Limpiando la carpeta de compilaciÃ³nâ€¦'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

Write-Host 'Copiando la aplicaciÃ³nâ€¦'
Copy-Item (Join-Path $root 'server.js') $stage
Copy-Item (Join-Path $root 'package.json') $stage
Copy-Item (Join-Path $root '.env.example') $stage
Copy-Item (Join-Path $root 'README.md') $stage
Copy-Item (Join-Path $root 'LICENCIAS.txt') $stage
Copy-Item (Join-Path $root 'public') $stage -Recurse
Copy-Item (Join-Path $root 'src') $stage -Recurse
Copy-Item $node (Join-Path $stage 'node.exe')

Write-Host 'Comprimiendo el paquete internoâ€¦'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $zip) { Remove-Item $zip -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stage,
  $zip,
  [System.IO.Compression.CompressionLevel]::NoCompression,
  $false
)

$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
$zipMb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "Paquete: $zipMb MB Â· SHA256 $hash"

Write-Host 'Generando el iconoâ€¦'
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

Write-Host 'Generando informaciÃ³n de compilaciÃ³nâ€¦'
$buildInfoText = @"
using System.Reflection;

[assembly: AssemblyTitle("Clubertool")]
[assembly: AssemblyDescription("Escáner web local con previsualización en memoria")]
[assembly: AssemblyProduct("Clubertool")]
[assembly: AssemblyCompany("Galdrux Inc")]
[assembly: AssemblyCopyright("Copyright (C) Galdrux")]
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

Write-Host 'Compilando Clubertool.exeâ€¦'
$dist = Split-Path -Parent $exe
if (-not (Test-Path $dist)) { New-Item -ItemType Directory -Path $dist | Out-Null }
if (Test-Path $exe) {
  try { Remove-Item $exe -Force }
  catch { throw 'No se pudo sobrescribir dist\Clubertool.exe. Cierra la aplicaciÃ³n si estÃ¡ abierta.' }
}

& $csc /nologo /target:winexe /optimize+ /platform:anycpu /codepage:65001 `
  "/win32icon:$ico" "/win32manifest:$build\app.manifest" "/resource:$zip,clubertool.dat" "/out:$exe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll `
  /reference:System.IO.Compression.FileSystem.dll `
  $launcher $buildInfo

if ($LASTEXITCODE -ne 0) { throw "La compilaciÃ³n fallÃ³ con el cÃ³digo $LASTEXITCODE." }

$exeMb = [math]::Round((Get-Item $exe).Length / 1MB, 1)
Write-Host ''
Write-Host "Listo: $exe ($exeMb MB)"
