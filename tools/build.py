#!/usr/bin/env python3
"""Assembles sites/ (what GitHub Pages publishes) and the translation extension from the sources."""
import json, shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC, TR, SITES = ROOT / "vazheh", ROOT / "translate", ROOT / "sites"
EXT = ROOT / "chrome-extension-translate"
# what the translation app takes over from the main app, unchanged
SHARED = ["fonts", "icons", "img", "engine", "js/vendor", "LICENSE",
          *[f"js/{n}.js" for n in ("catalog", "store", "server", "engine", "asr-worker", "helper-worker", "worklet", "audio", "media")]]
LOCAL_ONLY = shutil.ignore_patterns("models", "tt-models", "progress", "*.bat", "*.ps1", "*.py", "*.log", "server.pid", ".gitignore")


def copy(src, dst):
    if src.is_dir():
        shutil.copytree(src, dst, dirs_exist_ok=True)
    else:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)


def translate_app(dst):
    for name in SHARED:
        copy(SRC / name, dst / name)
    shutil.copytree(TR, dst, dirs_exist_ok=True, ignore=LOCAL_ONLY)


def main():
    for d in (SITES, EXT):
        shutil.rmtree(d, ignore_errors=True)
    shutil.copytree(ROOT / "web-root", SITES)
    shutil.copytree(SRC, SITES / "vazheh", ignore=LOCAL_ONLY)
    translate_app(SITES / "translate")

    translate_app(EXT)
    (EXT / "sw.js").unlink()
    (EXT / "manifest.webmanifest").unlink()
    base = json.loads((ROOT / "chrome-extension" / "manifest.json").read_text(encoding="utf-8"))
    base.update(name="Vazheh Translate", version="1.0",
                description="Two-way conversation and subtitle translation on your device.")
    if "action" in base:
        base["action"]["default_title"] = "Vazheh Translate"
    (EXT / "manifest.json").write_text(json.dumps(base, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    copy(ROOT / "chrome-extension" / "background.js", EXT / "background.js")
    for n in (16, 32, 48, 128):
        copy(ROOT / "chrome-extension" / "icons" / f"icon-{n}.png", EXT / "icons" / f"icon-{n}.png")
    (EXT / "INSTALL.txt").write_text(
        "Vazheh Translate for Chrome\n\n1. Download this folder (unzip if needed).\n2. Open chrome://extensions and turn on Developer mode.\n"
        "3. Click Load unpacked and choose this folder.\n4. Click the Vazheh Translate icon.\n\n"
        "Language files download the first time you use a language.\n", encoding="utf-8")
    print("built", SITES.name, "and", EXT.name)


main()
