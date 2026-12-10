#!/usr/bin/env bash
# Empaqueta la extensión en un .zip listo para cargar/subir a la Chrome Web Store.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./manifest.json').version")
OUT="dist/parafrasea-${VERSION}.zip"
mkdir -p dist
rm -f "$OUT"

python3 scripts/make_zip.py
python3 -c "
import zipfile, json, glob
z = zipfile.ZipFile(sorted(glob.glob('dist/*.zip'))[-1])
names = z.namelist()
assert 'manifest.json' in names, 'falta manifest.json en el zip'
json.loads(z.read('manifest.json'))
print('verificado:', len(names), 'entradas · manifest válido')
"