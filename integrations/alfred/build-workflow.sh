#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
python3 - <<'PY'
import pathlib, plistlib, zipfile

workflow_dir = pathlib.Path("workflow")
info_path = workflow_dir / "info.plist"
with info_path.open("rb") as fh:
    data = plistlib.load(fh)
assert data.get("bundleid") == "com.someplice.alfred", "Unexpected bundleid"

dist_dir = pathlib.Path("dist")
dist_dir.mkdir(exist_ok=True)
out = dist_dir / "Someplice.alfredworkflow"
with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for item in sorted(workflow_dir.iterdir()):
        if item.is_file() and item.name != ".DS_Store":
            zf.write(item, arcname=item.name)
print(f"Built {out}")
PY
