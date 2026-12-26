"""Rebuild the self-contained page after changing web/ or presets.json."""

import json
from pathlib import Path

root = Path(__file__).resolve().parent
web = root / "web"
html = (web / "index.template.html").read_text(encoding="utf-8")
spec = json.loads((root / "presets.json").read_text(encoding="utf-8"))
html = html.replace("/*__PRESETS__*/", json.dumps(spec, ensure_ascii=False).replace("</", "<\\/"))
for key, path in [
    ("CSS", "styles.css"),
    ("ENGINE", "engine.js"),
    ("APP", "app.js"),
    ("EXPORT", "export.js"),
]:
    html = html.replace("/*__" + key + "__*/", (web / path).read_text(encoding="utf-8"))
(root / "index.html").write_text(html, encoding="utf-8")
