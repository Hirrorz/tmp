"""Create a single-file offline copy of the replay, using only the Python standard library."""
from pathlib import Path
import argparse
import re

ROOT = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "DCP-Replay.html")
    args = parser.parse_args()
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    html = html.replace('<link rel="stylesheet" href="styles.css">', f"<style>\n{css}\n</style>")
    for name in ["data_v2.js", "model.js", "import.js", "app.js"]:
        source = (ROOT / name).read_text(encoding="utf-8")
        # Request IDs in a custom dataset can contain a literal closing tag.
        source = re.sub(r"</script", lambda m: r"<\/" + m[0][2:], source, flags=re.IGNORECASE)
        html = html.replace(f'<script src="{name}"></script>', f"<script>\n{source}\n</script>")
    args.output.write_text(html, encoding="utf-8")
    print(f"Wrote {args.output} ({args.output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
