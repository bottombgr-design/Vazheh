# Vazheh

On-device speech-to-text for Farsi and English.

| Folder | What it is |
|---|---|
| `vazheh/` | Web app. On Windows, start it with `run-web.bat` and stop it with `stop-web.bat`. |
| `android/` | Android wrapper. It copies `vazheh/` into the APK at build time. |
| `chrome-extension/` | Chrome extension with the built-in speech engine. See `INSTALL.txt`. |
| `chrome-extension-lite/` | Chrome extension that uses Chrome's own speech recognition, which may send audio online. See `INSTALL.txt`. |
| `dist/vazheh.apk` | Version 0.7 test build, signed with a temporary test key, not a release key. |

The extensions are built copies of the web app: a change in `vazheh/` does not reach them by itself.
Model files and signing keys are not kept in this repository.
