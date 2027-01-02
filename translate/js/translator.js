// Translation files are downloaded per language, only when that language is used, and then kept.
import { CORE_BYTES, SIZES } from "./tt-sizes.js";

const CACHE = "vazheh-translate-v1";
const SOURCES = [
  "./tt-models/",  // optional local copy next to the app
  "https://raw.githubusercontent.com/dkaraush/tinytranslate/7a5531ca12c0712394664dd7dc9f94d888c9a6c5/models/",
];
const key = name => "https://vazheh.invalid/tt/" + name;  // a fixed address also works inside extensions

// [file name, bytes] needed to translate from -> to
const files = (from, to) => [
  ["core.ttpack.gz", CORE_BYTES],
  [`${from}.ttpack.gz`, SIZES[from][0]], [`${from}_in.ttpack.gz`, SIZES[from][1]],
  [`${to}.ttpack.gz`, SIZES[to][0]], [`${to}_out.ttpack.gz`, SIZES[to][2]],
];

export async function missing(directions) {
  const c = await caches.open(CACHE), need = new Map();
  for (const [from, to] of directions) {
    if (from === to) continue;
    for (const [name, bytes] of files(from, to)) if (!(await c.match(key(name)))) need.set(name, bytes);
  }
  return need;
}

async function fetchFile(name, signal, onBytes) {
  let last;
  for (const src of SOURCES) {
    let got = 0;
    try {
      const r = await fetch(src + name, { signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const reader = r.body.getReader(), parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length; onBytes(value.length);
      }
      const blob = new Blob(parts);
      if (new Uint8Array(await blob.slice(0, 1).arrayBuffer())[0] === 0x3c) throw new Error("not a model file");
      // a cut-off download must not be kept
      await blob.stream().pipeThrough(new DecompressionStream("gzip")).pipeTo(new WritableStream()).catch(() => { throw new Error("damaged download"); });
      return blob;
    } catch (err) {
      if (signal?.aborted) throw err;
      onBytes(-got); last = err;
    }
  }
  throw last;
}

export async function download(directions, onProgress, signal) {
  const need = await missing(directions), c = await caches.open(CACHE);
  const total = [...need.values()].reduce((a, b) => a + b, 0);
  let done = 0;
  for (const name of need.keys()) {
    const blob = await fetchFile(name, signal, n => { done += n; onProgress(Math.min(1, done / total)); });
    await c.put(key(name), new Response(blob));
  }
  navigator.storage?.persist?.().catch(() => {});
}

// languages that have any translation file stored
export async function stored() {
  const c = await caches.open(CACHE), codes = new Set();
  for (const r of await c.keys()) {
    const code = r.url.split("/tt/")[1]?.split(/[._]/)[0];
    if (code && code !== "core") codes.add(code);
  }
  return [...codes];
}
export async function removeLanguage(code) {
  const c = await caches.open(CACHE);
  for (const suffix of ["", "_in", "_out"]) await c.delete(key(`${code}${suffix}.ttpack.gz`));
}

let worker, seq = 0;
const waiting = new Map();
async function engineBytes() {
  const get = async f => { const r = await fetch("engine-tt/" + f); if (!r.ok) throw new Error(f + ": " + r.status); return r.arrayBuffer(); };
  const relaxed = await get("tinytranslate-relaxed.wasm");
  return WebAssembly.validate(relaxed) ? relaxed : get("tinytranslate.wasm");
}
let ready;
const start = () => ready ??= engineBytes().then(wasm => send("init", { wasm }, [wasm])).catch(err => { ready = null; throw err; });
const call = async (type, data) => { await start(); return send(type, data); };

function send(type, data = {}, transfer = []) {
  if (!worker) {
    worker = new Worker("js/tt-worker.js");
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.dead) reset();
      data.error ? w?.reject(new Error(data.error)) : w?.resolve(data.result);
    };
    worker.onerror = () => reset("the translator stopped");
  }
  const id = ++seq;
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage({ type, id, ...data }, transfer); });
}
export function reset(reason = "the translator stopped") {
  worker?.terminate(); worker = ready = null;
  for (const w of waiting.values()) w.reject(new Error(reason));
  waiting.clear();
}

// call download() first: this only reads what is stored
export async function translate(text, from, to, ctrl = 0) {
  if (!text.trim() || from === to) return text;
  const pair = `${from}>${to}`;
  if (!(await call("has", { pair }))) {
    const c = await caches.open(CACHE), blobs = [];
    for (const [name] of files(from, to)) {
      const hit = await c.match(key(name));
      if (!hit) throw new Error("language files are missing");
      blobs.push(await hit.blob());
    }
    await call("core", { blob: blobs[0] });
    await call("pair", { pair, blobs: blobs.slice(1) });
  }
  return call("translate", { pair, text, ctrl });
}
