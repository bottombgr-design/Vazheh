// The browser's own speech recognition (Web Speech API), behind the same methods app.js used for the
// bundled engine. Nothing is downloaded or compiled by the extension.
// Recognition stays on this computer when the browser can do that for the language; otherwise the audio
// goes to the browser maker's online service, and only after the person has agreed.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const TAGS = { fa: "fa-IR", en: "en-US" };
const RATE = 16000;

async function onDevice(tag) {
  if (!SR.available) return false;
  try {
    const options = { langs: [tag], processLocally: true };
    let state = await SR.available(options);
    if (state === "downloadable" || state === "downloading") state = (await SR.install(options)) ? "available" : state;
    return state === "available";
  } catch { return false; }
}

// one utterance -> words, spread over its time span by length (the browser gives no word timings)
function toWords(text, start, end) {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  const total = parts.reduce((n, p) => n + p.length + 1, 0) || 1;
  let at = start;
  return parts.map(p => {
    const next = at + (end - start) * (p.length + 1) / total;
    const word = { start: at, end: next, text: p };
    at = next;
    return word;
  });
}

// one run of recognition; Chrome ends it by itself every so often, so it restarts while `alive`
class Listener {
  alive = true; pending = null; #rec; #done; #end;

  constructor({ tag, local, track, clock, onFinal, onPartial, onFail }) {
    this.#done = new Promise(r => this.#end = r);
    let quickEnds = 0;
    const begin = () => {
      const rec = this.#rec = new SR();
      rec.lang = tag; rec.continuous = true; rec.interimResults = true;
      if (local) rec.processLocally = true;
      const began = performance.now(), started = new Map();
      rec.onresult = e => {
        let partial = "", from = clock();
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i], text = r[0].transcript;
          if (!started.has(i)) started.set(i, Math.max(0, clock() - 1));
          if (r.isFinal) { this.pending = null; onFinal(toWords(text, started.get(i), Math.max(started.get(i) + .2, clock() - .3))); }
          else { partial += " " + text; from = Math.min(from, started.get(i)); }
        }
        this.pending = partial ? toWords(partial, from, Math.max(from + .2, clock())) : null;
        onPartial(this.pending || []);
      };
      rec.onerror = e => {
        if (e.error === "no-speech" || e.error === "aborted") return;
        this.alive = false;
        onFail(new Error(e.error === "network" ? "errOnline" : "errEngineBlocked"));
      };
      rec.onend = () => {
        if (this.pending) { onFinal(this.pending); this.pending = null; onPartial([]); }
        quickEnds = performance.now() - began < 500 ? quickEnds + 1 : 0;
        if (this.alive && quickEnds < 5) return begin();
        if (this.alive) { this.alive = false; onFail(new Error("errEngineBlocked")); }
        this.#end();
      };
      try { track ? rec.start(track) : rec.start(); }
      catch (err) { this.alive = false; onFail(new Error("errEngineBlocked")); this.#end(); }
    };
    begin();
  }

  // lets the last words arrive
  stop() {
    this.alive = false;
    this.#rec?.stop();
    return Promise.race([this.#done, new Promise(r => setTimeout(r, 8000))]);
  }

  abort() { this.alive = false; this.#rec?.abort(); this.#end(); }
}

export class Engine {
  onEvents = () => {};
  onError = () => {};
  #live = null; #file = null; #local = new Map();

  async start() { if (!SR) throw new Error("errEngineBlocked"); }

  async load() { await this.start(); return ["fa", "en"]; }

  forget() {}
  async detect() { return { lang: null, p: 0 }; }  // the browser cannot tell languages apart: one is chosen in Settings

  async #prepare(lang) {
    const tag = TAGS[lang] || lang;
    if (!this.#local.has(tag)) this.#local.set(tag, await onDevice(tag));
    const local = this.#local.get(tag);
    if (!local && localStorage.getItem("vazheh.online") !== "yes") {
      if (!confirm(ONLINE_ASK[document.documentElement.lang] || ONLINE_ASK.en)) throw new Error("errConsent");
      localStorage.setItem("vazheh.online", "yes");
    }
    return { tag, local };
  }

  // ---------- microphone ----------
  async startSession(lang) { this.#live = { ...await this.#prepare(lang), samples: 0, listener: null, failed: false }; }

  // the first chunk shows the microphone is open and allowed: recognition starts then
  push(pcm) {
    const live = this.#live;
    if (!live) return;
    live.samples += pcm.length;
    if (live.listener || live.failed) return;
    live.listener = new Listener({
      ...live, clock: () => live.samples / RATE,
      onFinal: words => this.onEvents([{ type: "commit", words }]),
      onPartial: open => this.onEvents([{ type: "partial", open, tail: [] }]),
      onFail: err => { live.failed = true; this.onError(err.message); },
    });
  }

  async stop() {
    const live = this.#live;
    await live?.listener?.stop();
    this.#live = null;
  }

  // ---------- files: the audio is played silently into the recognizer, so it takes as long as the audio ----------
  async file(pcm, lang, onProgress) {
    const { tag, local } = await this.#prepare(lang);
    const ctx = new AudioContext();
    let listener, timer;
    try {
      await ctx.resume();
      const buffer = ctx.createBuffer(1, pcm.length, RATE);
      buffer.copyToChannel(pcm, 0);
      const source = ctx.createBufferSource(), sink = ctx.createMediaStreamDestination();
      source.buffer = buffer;
      source.connect(sink);
      const words = [], length = buffer.duration;
      const t0 = ctx.currentTime + .3;
      await new Promise((resolve, reject) => {
        this.#file = { reject };
        listener = new Listener({
          tag, local, track: sink.stream.getAudioTracks()[0],
          clock: () => Math.min(length, Math.max(0, ctx.currentTime - t0)),
          onFinal: w => words.push(...w), onPartial: () => {}, onFail: reject,
        });
        source.start(t0);
        timer = setInterval(() => onProgress(Math.min(.99, Math.max(0, (ctx.currentTime - t0) / length))), 500);
        source.onended = () => setTimeout(resolve, 1500);
      });
      await listener.stop();
      return words;
    } finally {
      clearInterval(timer);
      listener?.abort();
      this.#file = null;
      ctx.close();
    }
  }

  dispose(reason = "stopped") {
    this.#live?.listener?.abort();
    this.#live = null;
    this.#file?.reject(new Error(reason));
  }
}

const ONLINE_ASK = {
  en: "This browser cannot recognize this language on your computer. Your audio would be sent to the browser maker's online speech service (Google in Chrome, Microsoft in Edge).\n\nContinue only if your workplace rules allow that for this audio.",
  fa: "این مرورگر نمی‌تواند این زبان را روی همین رایانه تشخیص دهد. صدای شما به سرویس آنلاین سازنده مرورگر (در کروم گوگل، در اج مایکروسافت) فرستاده می‌شود.\n\nفقط اگر قوانین محل کارتان برای این صدا اجازه می‌دهد ادامه دهید.",
};
