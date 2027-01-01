// Downloads speech packs once and keeps them in Cache Storage, so the app works offline afterwards.
import { MODEL_SOURCES, BASE_PACK } from "./catalog.js";
import { hasServer, api } from "./server.js";

// inside the Android app the English + Farsi files ship in the APK
const inApk = () => !!window.Android?.hasModels();  // false in the small "lite" APK
const bundled = name => inApk() && BASE_PACK.files.some(f => f.name === name);

const CACHE = "vazheh-models-v1";
// Cache Storage refuses chrome-extension: addresses, so the extension files its packs under a made-up https one.
const HOME = location.protocol === "chrome-extension:" ? "https://vazheh.invalid/" : location.href;
const key = name => new URL("__models__/" + name + ".gz", HOME).href;

// With the local host, packs are real files in the models/ folder next to the app.
const onDisk = async () => new Set(await (await api("models")).json());
const upload = (name, blob) => api("models/" + name + ".gz", "PUT", blob);

// Packs that an older version kept inside the browser are moved into models/ once.
export async function moveToFolder(packs) {
  if (!(await hasServer())) return;
  const c = await caches.open(CACHE), have = await onDisk();
  for (const f of packs.flatMap(p => p.files)) {
    const hit = await c.match(key(f.name));
    if (!hit) continue;
    if (!have.has(f.name + ".gz")) await upload(f.name, await hit.blob());
    await c.delete(key(f.name));
  }
}

export async function isInstalled(pack) {
  if (pack.base && inApk()) return true;
  if (await hasServer()) { const have = await onDisk(); return pack.files.every(f => have.has(f.name + ".gz")); }
  const c = await caches.open(CACHE);
  for (const f of pack.files) if (!(await c.match(key(f.name)))) return false;
  return true;
}

// unpacks to nowhere: gzip carries its own length and checksum
const checkGzip = blob => blob.stream().pipeThrough(new DecompressionStream("gzip")).pipeTo(new WritableStream())
  .catch(() => { throw new Error("errModel"); });

async function download(name, signal, onBytes) {
  let lastError;
  const local = await hasServer();
  for (const src of MODEL_SOURCES) {
    if (local && src === "./models/") continue;  // that folder is what we are filling
    let got = 0;
    try {
      const r = await fetch(src + name + ".gz", { signal, cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const reader = r.body.getReader(), parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length; onBytes(value.length);
      }
      const blob = new Blob(parts);
      const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
      // gzip, or already unpacked by the server; anything HTML-like is a host's "not found" page
      if (head[0] === 0x3c) throw new Error("errModel");
      if (head[0] === 0x1f && head[1] === 0x8b) await checkGzip(blob);  // a cut-off or damaged file is not stored
      return blob;
    } catch (err) {
      if (signal?.aborted) throw err;
      onBytes(-got); lastError = err;
    }
  }
  throw lastError;
}

export async function install(pack, onProgress, signal) {
  const local = await hasServer();
  const c = local ? null : await caches.open(CACHE);
  const have = local ? await onDisk() : null;
  const total = pack.files.reduce((s, f) => s + f.mb * 1e6, 0);
  let done = 0;
  const report = () => onProgress(Math.max(0, Math.min(1, done / total)));
  for (const f of pack.files) {
    if (local ? have.has(f.name + ".gz") : await c.match(key(f.name))) { done += f.mb * 1e6; report(); continue; }
    const blob = await download(f.name, signal, n => { done += n; report(); });
    if (local) await upload(f.name, blob);
    else await c.put(key(f.name), new Response(blob));
  }
  navigator.storage?.persist?.().catch(() => {});
}

export async function remove(pack) {
  if (await hasServer()) {
    for (const f of pack.files) await api("models/" + f.name + ".gz", "DELETE");
    return;
  }
  const c = await caches.open(CACHE);
  for (const f of pack.files) await c.delete(key(f.name));
}

export async function read(name) {
  const hit = bundled(name) || await hasServer()
    ? await fetch("models/" + name + ".gz", { cache: "no-store" })
    : await (await caches.open(CACHE)).match(key(name));
  if (!hit?.ok) throw new Error("errMissing");
  const buf = await hit.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
