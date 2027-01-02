// Talks to the local host (serve.ps1 / serve.py). On a static host none of this exists and the app uses browser storage.
let found;
export function hasServer() {
  return found ??= (async () => {
    if (window.Android || !["127.0.0.1", "localhost"].includes(location.hostname)) return false;
    try {
      const r = await fetch("api/ping", { cache: "no-store" });
      return r.ok && (await r.json()).app === "vazheh";
    } catch { return false; }
  })();
}

export async function api(path, method = "GET", body) {
  const r = await fetch("api/" + path, { method, body, cache: "no-store", headers: { "X-Vazheh": "1" } });
  if (!r.ok) throw new Error(`local server: ${r.status}`);
  return r;
}
