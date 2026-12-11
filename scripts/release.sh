#!/usr/bin/env bash
# Publica una versión: sube el número en manifest.json + package.json, commitea,
# taguea y empuja. El push del tag dispara .github/workflows/release.yml, que
# empaqueta el zip y lo publica en GitHub Releases.
#
#   npm run release          # patch  (0.2.0 → 0.2.1)
#   npm run release minor    # minor  (0.2.1 → 0.3.0)
#   npm run release major    # major  (0.3.0 → 1.0.0)
set -euo pipefail
cd "$(dirname "$0")/.."

LEVEL="${1:-patch}"
case "$LEVEL" in
  patch|minor|major) ;;
  *) echo "uso: npm run release [patch|minor|major]"; exit 1 ;;
esac

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[ "$BRANCH" = "main" ] || { echo "✗ estás en '$BRANCH': cambia a main antes de publicar"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "✗ hay cambios sin commitear"; git status --short; exit 1; }

python3 - "$LEVEL" <<'PY'
import json, pathlib, sys

level = sys.argv[1]
new_version = None
for name in ('manifest.json', 'package.json'):
    path = pathlib.Path(name)
    data = json.loads(path.read_text(encoding='utf-8'))
    major, minor, patch = (int(part) for part in data['version'].split('.'))
    if level == 'major':
        major, minor, patch = major + 1, 0, 0
    elif level == 'minor':
        minor, patch = minor + 1, 0
    else:
        patch += 1
    data['version'] = f'{major}.{minor}.{patch}'
    new_version = data['version']
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'  {name} → {data["version"]}')
PY

VERSION="$(node -p "require('./manifest.json').version")"

echo "▶ tests"
npm test >/dev/null || { echo "✗ los tests fallan: no publico"; exit 1; }

git add manifest.json package.json
git commit -q -m "chore: versión $VERSION"
git tag "v$VERSION"
git push -q origin main
git push -q origin "v$VERSION"

echo "✓ v$VERSION publicada. GitHub Actions construye el zip:"
echo "  https://github.com/$(git config --get remote.origin.url | sed -E 's#.*github.com[:/]([^/]+/[^/.]+)(\.git)?#\1#')/releases/tag/v$VERSION"
