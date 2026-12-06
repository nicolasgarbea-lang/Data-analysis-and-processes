"""Inline CSS, three.js, fonts, assets and the three JS parts into one self-contained HTML file.

Usage: python3 build.py [output-name]          (run from anywhere)
Default output: <this folder>/site_v1.html

- JS order: core.js + scenes.js + engine.js, wrapped in one async IIFE so they share scope.
- Any "asset:<file>" string in index.html, style.css or the JS is replaced by a data URL of
  template/assets/<file> (png, jpg, webp, gif, svg, mp4, webm, woff2). Works offline, no server needed.
"""
import base64
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
SRC, VENDOR, ASSETS = HERE / "src", HERE / "vendor", HERE / "assets"
MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
        ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm", ".woff2": "font/woff2"}


def data_url(path: pathlib.Path) -> str:
    mime = MIME.get(path.suffix.lower(), "application/octet-stream")
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def inline_assets(text: str, where: str) -> str:
    def sub(m: re.Match) -> str:
        f = ASSETS / m.group(1)
        if not f.exists():
            sys.exit(f"build failed: {where} uses asset:{m.group(1)} but {f} does not exist")
        if f.stat().st_size > 8 * 1024 * 1024:
            print(f"warning: {f.name} is {f.stat().st_size / 1e6:.1f} MB; the HTML will be slow to open. Compress it.")
        return data_url(f)
    return re.sub(r"asset:([A-Za-z0-9_.\-/]+)", sub, text)


def main() -> None:
    out = HERE / (sys.argv[1] if len(sys.argv) > 1 else "site_v1.html")
    css = (SRC / "style.css").read_text()
    css = css.replace("__GEIST__", data_url(VENDOR / "Geist.woff2")).replace("__GEISTMONO__", data_url(VENDOR / "Geist_Mono.woff2"))
    css = inline_assets(css, "style.css")
    html = inline_assets((SRC / "index.html").read_text(), "index.html")
    three = (VENDOR / "three.min.js").read_text()
    parts = [inline_assets((SRC / f).read_text(), f) for f in ("core.js", "scenes.js", "engine.js")]
    app = '(async () => {\n"use strict";\n' + "\n".join(parts) + '\n})().catch((e) => { console.error(e); document.body.insertAdjacentHTML("beforeend", `<pre style="position:fixed;left:20px;bottom:60px;z-index:9;color:#c00;font:12px monospace">${e.stack || e}</pre>`); });\n'
    # split the template once per placeholder; inlined code is never scanned for placeholders
    head, rest = html.split("__CSS__")
    mid, rest = rest.split("__THREE__")
    mid2, tail = rest.split("__APP__")
    out.write_text(head + css + mid + three.replace("</script", "<\\/script") + mid2 + app.replace("</script", "<\\/script") + tail)
    print(f"wrote {out} ({out.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
