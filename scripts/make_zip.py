"""Empaqueta la extensión en dist/parafrasea-<version>.zip (sin depender del binario `zip`)."""
import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INCLUDE = ["manifest.json", "src", "icons", "README.md", "LICENSE"]
SKIP_DIRS = {"__pycache__", "node_modules", "dist", ".git"}


def iter_files():
    for entry in INCLUDE:
        full = os.path.join(ROOT, entry)
        if os.path.isfile(full):
            yield full
        elif os.path.isdir(full):
            for dirpath, dirnames, filenames in os.walk(full):
                dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
                for name in filenames:
                    if name.endswith((".pyc", ".pyo")):
                        continue
                    yield os.path.join(dirpath, name)


def main():
    with open(os.path.join(ROOT, "manifest.json"), encoding="utf-8") as fh:
        version = json.load(fh)["version"]

    out = os.path.join(ROOT, "dist", f"parafrasea-{version}.zip")
    os.makedirs(os.path.dirname(out), exist_ok=True)

    files = sorted(iter_files())
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in files:
            zf.write(path, os.path.relpath(path, ROOT))

    size = os.path.getsize(out)
    print(f"→ {out} ({len(files)} archivos, {size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()