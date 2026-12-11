#!/usr/bin/env bash
# Sincroniza la extensión instalada con la última versión publicada.
# La extensión detecta el cambio y se recarga sola (Ajustes → Actualizaciones).
#
# Uso:
#   ./scripts/update.sh                 # actualiza la carpeta de este repo
#   ./scripts/update.sh ~/Parafrasea     # actualiza otra carpeta (la que cargaste en Brave)
#
# Si la carpeta es un repo git → git pull. Si no → descarga el zip de la última release.
set -euo pipefail

REPO="${PARAFRASEA_REPO:-xmaichel/parafrasea}"
DEST="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
DEST="$(cd "$DEST" && pwd)"

echo "→ extensión en $DEST"

if [ -d "$DEST/.git" ]; then
  echo "→ git pull"
  git -C "$DEST" pull --ff-only
else
  echo "→ descargando última release de $REPO"
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT

  URL="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); a=[x for x in d["assets"] if x["name"].endswith(".zip")][0]; print(a["browser_download_url"])')"
  curl -fsSL "$URL" -o "$TMP/ext.zip"

  python3 - "$TMP/ext.zip" "$DEST" <<'PY'
import shutil, sys, zipfile, pathlib

zip_path, dest = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
with zipfile.ZipFile(zip_path) as zf:
    for name in zf.namelist():
        if name.endswith('/'):
            continue
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with zf.open(name) as src, open(target, 'wb') as out:
            shutil.copyfileobj(src, out)
print('  archivos extraídos')
PY
fi

VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$DEST/manifest.json")"
echo "✓ Parafrasea $VERSION lista en $DEST"
echo "  Brave la recargará sola en ≤1 h (o Ajustes → «Buscar actualización ahora»)."