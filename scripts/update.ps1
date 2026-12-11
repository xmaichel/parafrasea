# Sincroniza la extensión instalada con la última versión publicada.
# La extensión detecta el cambio y se recarga sola (Ajustes → Actualizaciones).
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File .\update.ps1
#   powershell -ExecutionPolicy Bypass -File .\update.ps1 -Destino "C:\Users\Tu\Parafrasea"
#
# Si la carpeta es un repo git → git pull. Si no → descarga el zip de la última release.

param(
    [string]$Destino = (Split-Path -Parent $PSScriptRoot),
    [string]$Repo = "xmaichel/parafrasea"
)

$ErrorActionPreference = "Stop"
$Destino = (Resolve-Path $Destino).Path
Write-Host "-> extension en $Destino"

if (Test-Path (Join-Path $Destino ".git")) {
    Write-Host "-> git pull"
    & git -C $Destino pull --ff-only
    if ($LASTEXITCODE -ne 0) { throw "git pull fallo (codigo $LASTEXITCODE)" }
}
else {
    Write-Host "-> descargando ultima release de $Repo"
    $release = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -like "*.zip" } | Select-Object -First 1
    if (-not $asset) { throw "la release no tiene zip" }

    $tmp = Join-Path $env:TEMP ("parafrasea-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $zip = Join-Path $tmp $asset.name
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $Destino -Force
    Remove-Item -Recurse -Force $tmp
    Write-Host "  archivos extraidos"
}

$manifest = Get-Content (Join-Path $Destino "manifest.json") -Raw | ConvertFrom-Json
Write-Host "OK Parafrasea $($manifest.version) lista en $Destino"
Write-Host "   Brave la recargara sola en <=1 h (o Ajustes -> 'Buscar actualizacion ahora')."
