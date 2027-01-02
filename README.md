# Vazheh

On-device speech to text, and (in Vazheh Translate) translation.

## Use it

| | Vazheh (speech to text) | Vazheh Translate (conversation and subtitles) |
|---|---|---|
| **Web** | https://bottombgr-design.github.io/Vazheh/vazheh/ | https://bottombgr-design.github.io/Vazheh/translate/ |
| **Chrome extension** | `chrome-extension/` (or `chrome-extension-lite/`) | `chrome-extension-translate/` |
| **Android** | `dist/vazheh.apk` | `dist/vazheh-translate.apk` |

For an extension: download the repository, open `chrome://extensions`, turn on Developer mode, choose *Load unpacked* and pick the folder.
The APKs in `dist/` are test builds signed with a temporary key.

## Folders

| Folder | What it is |
|---|---|
| `vazheh/` | Source of the speech-to-text app. On Windows, `run-web.bat` starts it. |
| `translate/` | Source of Vazheh Translate. It reuses the speech parts of `vazheh/`. |
| `sites/` | The two websites, as published by GitHub Pages. Built, do not edit. |
| `web-root/` | The chooser page of the website. |
| `android/` | Android apps: `app` (Vazheh) and `translate`. |
| `tools/build.py` | Rebuilds `sites/` and `chrome-extension-translate/` from the sources. Run it after changing a source. |

## Languages

Nothing is downloaded until a language is used. Translation comes from [tinytranslate](https://github.com/dkaraush/tinytranslate)
(Apache 2.0) and speech recognition from tinyasr. Model files and signing keys are not kept in this repository.
