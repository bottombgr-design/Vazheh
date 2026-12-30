# Vazheh Android test build (not yet compiled)

Keep this `android` folder next to the `vazheh` folder.

1. Install Android Studio with Android SDK 35.
2. Open the `android` folder and let Gradle sync (needs internet).
3. Build > Build APK(s). The APK is in `app/build/outputs/apk/debug/`.
4. On first launch, download the English + Farsi pack (needs internet once).

Check on a real phone: startup, model download, offline restart, microphone,
audio and video files, pause and resume, TXT/SRT/VTT/JSON saving, share, copy,
Edit words, back button, speed and memory on a long file.

Expect single-threaded recognition in WebView, so it may be slower than a desktop browser.
There is no background transcription, app icon or release (AAB) setup yet.
