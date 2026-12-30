# Vazheh (واژه)

Speech to text for **Farsi and English** that runs on your own device. Audio is never uploaded.
Project repository: [Ronin9388/Vazheh](https://github.com/Ronin9388/Vazheh). Built on [tinyasr](https://github.com/dkaraush/tinyasr). Installable web app (phone and desktop), works offline.

## Run it

**Windows (nothing to install):** double-click `run-web.bat`. A hidden local server starts, the browser opens and the window closes.
Double-click `stop-web.bat` to shut the server down.
If Windows says "access denied", run `fix-access.bat`.

**Other computers:** `python3 serve.py`, then open http://localhost:8080 (optional; Python is not needed for the Windows launcher).

**Your phone (needs HTTPS):** put this folder on any static host.
- Netlify: drag the folder onto https://app.netlify.com/drop
- GitHub Pages: push the folder to a repository, then Settings → Pages → Deploy from a branch

Open the address, tap **Download English + Farsi** (about 37 MB, once), then use your browser's
"Add to Home Screen" / "Install app".

## What it does
- Live dictation and streamed audio / video transcription, with punctuation and paragraphs
- Long files are read directly (not played through) and transcribed in parts of about 180 s, cut at pauses, then joined
- Every part has its own text box and percentage, with an overall percentage and time left
- Progress is kept in `progress/progress.json`: pause, close or crash, then press Continue. It is emptied at 100 % or with "Clear saved progress"
- Built-in audio and video player; tap a word or a part's time to jump there
- Auto-detects Farsi or English, or pick one (one language per recording)
- Tap a word to play the audio from there
- Copy, share, save as text or subtitles (.srt), save the recording (.wav)
- English and Persian interface, right-to-left, light and dark
- Optional language packs (about 30–40 MB each): a second Persian model and the other tinyasr languages

## Model files
With `run-web.bat` (or `serve.py`) the packs are saved in the `models/` folder. They are downloaded from
[this repository](https://github.com/Ronin9388/Vazheh/tree/main/models); you can also copy the `.gz` files there by hand.
On a static host the browser keeps them instead.

## Code map
`js/catalog.js` packs · `js/store.js` model storage · `js/asr-worker.js` engine · `js/media.js` file reader ·
`js/progress.js` resume data · `js/app.js` interface · `serve.ps1` / `serve.py` local server.
After changing a file, bump `VERSION` in `sw.js`.

## Credits and licence
GPL-3.0-or-later (see `LICENSE`), as required by tinyasr, whose prebuilt WebAssembly is in `engine/`
(source: https://github.com/dkaraush/tinyasr at commit 39021c5). The threading host and audio resampling
follow tinyasr's web demo. Silero VAD (MIT). [mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0) reads media files. Fonts: Vazirmatn and Inter (SIL OFL).
Design references: awesome-design-md (ElevenLabs analysis) and ui-ux-pro-max.

