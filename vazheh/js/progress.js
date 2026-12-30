// What has been prepared of the current file, as JSON: progress/progress.json with the local host,
// browser storage otherwise. Emptied when the file reaches 100 % or with the Clear button.
import { hasServer, api } from "./server.js";

const KEY = "vazheh.progress";
let queue = Promise.resolve(), pending = null;

const local = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };

export async function load() {
  let disk = null;
  if (await hasServer()) try { disk = await (await api("progress")).json(); } catch (err) { console.warn(err); }
  const mirror = local();
  const [d, m] = [disk, mirror].map(j => valid(j) ? j : null);
  const best = (d?.updated || 0) >= (m?.updated || 0) ? d || m : m;
  return best;
}

// a damaged or half-written file is ignored instead of breaking startup
export const valid = j => !!(j && typeof j.file?.name === "string" && j.duration > 0 &&
  Array.isArray(j.chunks) && j.chunks.length && j.chunks.every(c => c && typeof c === "object" && typeof c.state === "string"));

// writes go one after another; only the newest state waits in line
export function save(job) {
  job.updated = Date.now();
  const text = JSON.stringify(job);
  try { localStorage.setItem(KEY, text); } catch {}
  const idle = pending === null;
  pending = text;
  if (idle) queue = queue.then(async () => {
    const body = pending; pending = null;
    if (body && await hasServer()) await api("progress", "PUT", body).catch(err => console.warn(err));
  });
  return queue;
}

export async function clear() {
  pending = "";
  try { localStorage.removeItem(KEY); } catch {}
  await queue;
  pending = null;
  if (await hasServer()) await api("progress", "DELETE").catch(err => console.warn(err));
  await source("delete").catch(() => {});
}

// a copy of the file being prepared, so it can be continued after closing the browser
export async function source(action, value) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("vazheh-projects", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files");
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("files", action === "get" ? "readonly" : "readwrite"), os = tx.objectStore("files");
      const req = action === "get" ? os.get("active") : action === "put" ? os.put(value, "active") : os.clear();
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
