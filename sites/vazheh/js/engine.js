// Page-side handle on the recognition worker.
import { read } from "./store.js";
import { BASE_PACK } from "./catalog.js";

export class Engine {
  onEvents = () => {};
  onError = () => {};
  #worker; #seq = 0; #waiting = new Map(); #progress = new Map(); #ready; #loaded; #langs = [];

  constructor(threads) { this.threads = threads; }

  // after a crash or a pause: drop the worker and fail whatever was waiting; the next call starts a fresh one
  dispose(reason = "stopped") {
    this.#worker?.terminate();
    this.#worker = this.#ready = this.#loaded = null;
    for (const w of this.#waiting.values()) w.reject(new Error(reason));
    this.#waiting.clear();
    this.#progress.clear();
  }

  #call(msg, transfer = []) {
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.#worker.postMessage({ ...msg, id }, transfer);
    });
  }

  start() {
    return this.#ready ??= (async () => {
      const script = await fetch("js/asr-worker.js", { cache: "no-store" }).catch(() => null);
      if (!script?.ok) throw new Error("errBlocked");
      const worker = this.#worker = new Worker("js/asr-worker.js");
      this.#worker.onmessage = ({ data }) => {
        if (data.type === "reply") {
          const w = this.#waiting.get(data.id);
          this.#waiting.delete(data.id);
          data.error ? w?.reject(new Error(data.error)) : w?.resolve(data.result);
        } else if (data.type === "events") this.onEvents(data.ev);
        else if (data.type === "progress") this.#progress.get(data.job)?.(data.done);
        else if (data.type === "error") this.onError(data.error);
      };
      this.#worker.onerror = e => { const msg = "errCrash"; this.dispose(msg); this.onError(msg); };
      const cores = navigator.hardwareConcurrency || 2;
      const threads = self.crossOriginIsolated ? this.threads || Math.min(4, Math.max(1, cores - 1)) : 1;
      const get = async f => { const r = await fetch(f); if (!r.ok) throw new Error(f + ": " + r.status); return r.arrayBuffer(); };
      // relaxed-SIMD build where the browser has it (same results, faster)
      const pick = async name => {
        const b = await get(`engine/${name}-relaxed.wasm`).catch(() => null);
        return b && WebAssembly.validate(b) ? b : get(`engine/${name}.wasm`);
      };
      const [wasm, mt, vad, para, lid] = await Promise.all([
        pick("tinyasr"), threads > 1 ? pick("tinyasr-mt").catch(() => null) : null,
        read("silero_vad.onnx"), read("tinypar.tpar"), read("tinylid.bin"),
      ]);
      if (this.#worker !== worker) throw new Error("errCrash");
      await this.#call({ type: "init", wasm, mt, vad, para, lid, threads }, [wasm, vad, para, lid, ...(mt ? [mt] : [])]);
    })().catch(err => { this.dispose(err.message); throw err; });
  }

  async load(pack = BASE_PACK) {
    await this.start();
    if (this.#loaded === pack.model) return this.#langs;
    const buf = await read(pack.model);
    this.#loaded = null;
    this.#langs = (await this.#call({ type: "load", buf }, [buf])).langs;
    this.#loaded = pack.model;
    return this.#langs;
  }

  forget(pack) { if (this.#loaded === pack.model) this.#loaded = null; }
  async detect(pcm, candidates) { await this.start(); return this.#call({ type: "detect", pcm, candidates }, [pcm.buffer]); }
  startSession(lang) { return this.#call({ type: "start", lang }); }
  push(pcm) { this.#worker.postMessage({ type: "audio", pcm }, [pcm.buffer]); }
  stop() { return this.#call({ type: "stop" }); }
  // one part of a file -> its words, timed from the start of the part
  async file(pcm, lang, onProgress) {
    const job = ++this.#seq;
    this.#progress.set(job, onProgress);
    try { return (await this.#call({ type: "file", pcm, lang, job }, [pcm.buffer])).words; }
    finally { this.#progress.delete(job); }
  }
}
