import { LANGUAGES, language, speechPack } from "./languages.js";
import { PACKS, BASE_PACK, packSize, langName } from "./catalog.js";
import * as tt from "./translator.js";
import * as store from "./store.js";
import * as sub from "./subtitles.js";
import { Engine } from "./engine.js";
import { openMic, join } from "./audio.js";
import { openMedia } from "./media.js";

const $ = id => document.getElementById(id);
const pref = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("vztr." + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("vztr." + k, JSON.stringify(v)); } catch {} },
};
const native = window.Android;
const engine = new Engine();
let busy = null;  // what is using the engines: "download" | "record" | "talk" | "subs"

// ---------- notice bar ----------
function notice(text, { error = false, progress, action, onAction } = {}) {
  $("notice").hidden = !text;
  $("notice").classList.toggle("error", error);
  $("noticeText").textContent = text || "";
  $("noticeBar").hidden = progress === undefined;
  if (progress !== undefined) $("noticeBar").value = progress;
  $("noticeAction").hidden = !action;
  $("noticeAction").textContent = action || "";
  $("noticeAction").onclick = onAction || null;
}
const fail = err => { console.warn(err); notice("Something went wrong: " + (err.message || err), { error: true }); };

// ---------- downloads, only for what is used ----------
const mb = bytes => Math.max(1, Math.round(bytes / 1e6));

// hear: [language id, other id] pairs that need speech recognition; directions: [from id, to id] to translate
async function needs(directions, hear) {
  const pairs = directions.map(([a, b]) => [language(a).tt, language(b).tt]);
  const files = await tt.missing(pairs);
  const packs = new Map();
  for (const [id, other] of hear) {
    for (const p of [BASE_PACK, speechPack(id, other)]) if (p && !(await store.isInstalled(p))) packs.set(p.id, p);
  }
  const bytes = [...files.values()].reduce((a, b) => a + b, 0) + [...packs.values()].reduce((s, p) => s + packSize(p) * 1e6, 0);
  return { pairs, packs: [...packs.values()], bytes };
}

let abort = null;
async function fetchNeeds({ pairs, packs, bytes }) {
  if (!bytes) return;
  abort = new AbortController();
  const ttBytes = [...(await tt.missing(pairs)).values()].reduce((a, b) => a + b, 0);
  let done = 0;
  const show = now => notice(`Downloading ${mb(bytes)} MB…`, { progress: now / bytes, action: "Cancel", onAction: () => abort.abort() });
  show(0);
  if (ttBytes) { await tt.download(pairs, p => show(p * ttBytes), abort.signal); done += ttBytes; }
  for (const pack of packs) {
    await store.install(pack, p => show(done + p * packSize(pack) * 1e6), abort.signal);
    done += packSize(pack) * 1e6;
  }
  notice("");
}

async function ensure(directions, hear) {
  const need = await needs(directions, hear);
  try { await fetchNeeds(need); return true; }
  catch (err) {
    if (abort?.signal.aborted) notice("");
    else { console.warn(err); notice("The download failed. Check your connection and try again.", { error: true }); }
    return false;
  }
}

// ---------- language pickers ----------
function fill(select, list, value) {
  select.replaceChildren(...list.map(l => new Option(l.label, l.id)));
  select.value = list.some(l => l.id === value) ? value : list[0].id;
}
const spoken = LANGUAGES.filter(l => l.speech);

// loads the speech pack for a language and returns the code the model itself uses
async function loadSpeech(id, other) {
  const want = language(id).speech;
  const langs = await engine.load(speechPack(id, other));
  const code = langs.find(l => l === want) || langs.find(l => l.split(/[-_]/)[0] === want.split("-")[0]);
  if (!code) throw new Error("no speech model for " + language(id).name);
  return code;
}

// A short turn is read both ways the engine offers, because either one can now and then skip a sentence;
// the fuller reading wins.
async function hearTurn(pcm, code) {
  const textOf = words => words.filter(w => !/^\n+$/.test(w.text)).reduce((s, w) => s + (s && !w.join ? " " : "") + w.text, "");
  let live = [];
  engine.onEvents = events => {
    for (const e of events) {
      if (e.type === "commit") live.push(...e.words);
      else if (e.type === "replace") live = [...e.words];
    }
  };
  await engine.startSession(code);
  for (let o = 0; o < pcm.length; o += 8000) engine.push(pcm.slice(o, o + 8000));
  await engine.stop();
  engine.onEvents = () => {};
  const whole = textOf(await engine.file(pcm.slice(), code, () => {})), streamed = textOf(live);
  return streamed.length > whole.length * 1.25 ? streamed : whole;  // the whole-recording reading is usually more exact
}

// ---------- conversation ----------
const sides = {};
for (const el of document.querySelectorAll(".side")) {
  const side = el.dataset.side;
  sides[side] = { el, select: el.querySelector("select"), log: el.querySelector(".log"), mic: el.querySelector(".mic"), input: el.querySelector("input") };
}
fill(sides.a.select, spoken, pref.get("a", "en"));
fill(sides.b.select, spoken, pref.get("b", "es"));
const other = side => side === "a" ? "b" : "a";
const lang = side => sides[side].select.value;
let turns = pref.get("turns", []);  // {side, from, to, text, translation}
let recording = null;

async function offer() {
  if (busy) return;
  const a = lang("a"), b = lang("b");
  const need = await needs([[a, b], [b, a]], [[a, b], [b, a]]);
  if (busy || a !== lang("a") || b !== lang("b")) return;
  if (!need.bytes) return notice("");
  notice(`${language(a).name} and ${language(b).name} need a ${mb(need.bytes)} MB download.`, {
    action: "Download", onAction: async () => {
      busy = "download"; render();
      if (await ensure([[a, b], [b, a]], [[a, b], [b, a]])) notice("Ready.");
      busy = null; render();
    },
  });
}

function render() {
  for (const [side, s] of Object.entries(sides)) {
    s.mic.textContent = recording?.side === side ? "■ Stop" : "🎤 Speak";
    s.mic.classList.toggle("recording", recording?.side === side);
    s.mic.disabled = !!busy && recording?.side !== side;
    s.select.disabled = !!busy;
    s.input.nextElementSibling.disabled = !!busy;
    s.log.replaceChildren(...turns.map((turn, i) => bubble(turn, i, side)));
    s.log.scrollTop = s.log.scrollHeight;
  }
  $("clearTalk").disabled = !!busy || !turns.length;
}

// each person reads every turn in their own language, large, with the other wording under it
function bubble(turn, index, side) {
  const li = document.createElement("li");
  const mine = turn.side === side;
  li.className = mine ? "mine" : "";
  const line = (cls, text, code) => { const p = document.createElement("div"); p.className = cls; p.dir = "auto"; p.lang = language(code)?.tt || code; p.textContent = text; return p; };
  li.append(line("main", mine ? turn.text : turn.translation, mine ? turn.from : turn.to));
  li.append(line("other", mine ? turn.translation : turn.text, mine ? turn.to : turn.from));
  const button = (label, fn) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.disabled = !!busy; b.onclick = fn; li.append(b); };
  button("🔊 Play", () => say(turn.translation, turn.to));
  if (mine) button("Fix", () => {
    const text = prompt("Correct the text:", turn.text);
    if (text?.trim()) addTurn(side, text.trim(), index);
  });
  return li;
}

function say(text, id) {
  const code = language(id).tt;
  const missing = () => notice(`This device has no voice for ${language(id).name}, so the translation is shown only.`);
  if (native?.speak) { if (!native.speak(text, code)) missing(); return; }
  if (!window.speechSynthesis) return missing();
  const voices = speechSynthesis.getVoices();
  const voice = voices.find(v => v.localService && v.lang.toLowerCase().startsWith(code)) || voices.find(v => v.lang.toLowerCase().startsWith(code));
  if (voices.length && !voice) return missing();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = voice?.lang || code; if (voice) u.voice = voice;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

async function addTurn(side, text, replaceAt) {
  const from = lang(side), to = lang(other(side));
  const prior = busy;
  busy = "talk"; render();
  try {
    if (!(await ensure([[from, to]], []))) return false;
    notice("Translating…");
    const translation = await tt.translate(text, language(from).tt, language(to).tt, language(to).variant << 7);
    const turn = { side, from, to, text, translation };
    if (replaceAt === undefined) turns.push(turn); else turns[replaceAt] = turn;
    turns = turns.slice(-50); pref.set("turns", turns);
    notice("");
    if ($("speak").checked) say(translation, to);
    return true;
  } catch (err) { fail(err); return false; }
  finally { busy = prior === "talk" ? null : prior; render(); }
}

async function startRecording(side) {
  const from = lang(side), to = lang(other(side));
  busy = "download"; render();
  if (!(await ensure([[from, to]], [[from, to]]))) { busy = null; return render(); }
  try {
    window.speechSynthesis?.cancel(); native?.stopSpeaking?.();
    const chunks = [];
    let length = 0;
    const mic = await openMic(chunk => {
      chunks.push(chunk.slice()); length += chunk.length;
      if (length > 90 * 16000) stopRecording();  // one turn, not a lecture
    });
    recording = { side, from, to, chunks, mic };
    busy = "record"; native?.keepAwake(true);
    notice(`Listening in ${language(from).name}. Tap Stop when done.`);
  } catch (err) {
    busy = null;
    notice(err.name === "NotAllowedError" ? "Allow the microphone to speak." : "The microphone could not start: " + err.message, { error: true });
  }
  render();
}

async function stopRecording() {
  const r = recording;
  if (!r) return;
  recording = null; r.mic.close(); busy = "talk"; native?.keepAwake(false); render();
  try {
    notice("Writing what was said…");
    const pcm = join(r.chunks);
    await engine.start();
    const code = await loadSpeech(r.from, r.to);
    const text = await hearTurn(pcm, code);
    if (!text) notice("No speech was heard. Try again, closer to the microphone.", { error: true });
    else await addTurn(r.side, text);
  } catch (err) { engine.dispose(); fail(err); }
  busy = null; render();
}

for (const [side, s] of Object.entries(sides)) {
  s.mic.onclick = () => recording ? stopRecording() : !busy && startRecording(side);
  s.select.onchange = () => { pref.set(side, s.select.value); render(); offer(); };
  s.el.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const text = s.input.value.trim();
    if (text && !busy && await addTurn(side, text)) s.input.value = "";
  };
}
$("speak").checked = pref.get("speak", true);
$("speak").onchange = () => pref.set("speak", $("speak").checked);
$("face").checked = pref.get("face", false);
const face = () => $("talk").classList.toggle("face", $("face").checked);
$("face").onchange = () => { pref.set("face", $("face").checked); face(); };
$("clearTalk").onclick = () => { if (confirm("Clear the conversation?")) { turns = []; pref.set("turns", []); render(); } };

// ---------- subtitles ----------
fill($("from"), LANGUAGES, pref.get("from", "en"));
fill($("to"), LANGUAGES, pref.get("to", "fa"));
let file = null, cues = [], cuesLang = "", job = null, sourceCues = null, sourceKey = "";
const isText = f => /\.(srt|vtt)$/i.test(f.name);

function subsUi() {
  $("go").disabled = !file || !!job;
  $("stop").hidden = !job;
  $("pick").disabled = $("from").disabled = $("to").disabled = !!job;
}
$("pick").onclick = () => $("file").click();
$("file").onchange = () => {
  const f = $("file").files[0];
  $("file").value = "";
  if (!f) return;
  file = f; cues = []; sourceCues = null;
  renderCues(); notice("");
  $("fileName").textContent = f.name;
  $("result").hidden = true;
  const v = $("video");
  if (v.src) URL.revokeObjectURL(v.src);
  $("preview").hidden = isText(f);
  if (isText(f)) v.removeAttribute("src"); else v.src = URL.createObjectURL(f);
  $("caption").textContent = "";
  subsUi();
};
for (const id of ["from", "to"]) $(id).onchange = () => pref.set(id, $(id).value);

async function readText(f) {
  const bytes = await f.arrayBuffer();
  const b = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch {  // an old single-byte subtitle file
    const legacy = { fa: 1256, ar: 1256, ur: 1256, ru: 1251, uk: 1251, bg: 1251, he: 1255, el: 1253, tr: 1254, pl: 1250, cs: 1250, hu: 1250, ro: 1250 };
    return new TextDecoder("windows-" + (legacy[language($("from").value).tt] || 1252)).decode(bytes);
  }
}

async function transcribe(from, me) {
  const media = await openMedia(file);
  const words = [];
  try {
    await engine.start();
    const code = await loadSpeech(from);
    for await (const { pcm, start } of media.parts(60)) {
      if (me.stopped) break;
      const offset = start / 16000;
      const part = await engine.file(pcm, code, p => notice("Writing the transcript…", { progress: Math.min(1, (offset + p * pcm.length / 16000) / media.duration) }));
      for (const w of part) { w.start += offset; w.end += offset; words.push(w); }
      part.length && words.push({ text: "\n", start: words.at(-1).end, end: words.at(-1).end });
    }
  } finally { media.close(); }
  return sub.fromWords(words);
}

$("go").onclick = async () => {
  if (busy) return notice("Please wait for the current task to finish.");
  const from = $("from").value, to = $("to").value;
  const text = isText(file);
  if (language(from).tt === language(to).tt) return notice("Choose two different languages.", { error: true });
  if (!text && !language(from).speech) return notice(`${language(from).name} speech is not supported. Use an SRT or VTT file for it.`, { error: true });
  const me = job = { stopped: false };
  busy = "subs"; subsUi(); render(); native?.keepAwake(true);
  try {
    if (!(await ensure([[from, to]], text ? [] : [[from]]))) return;
    const key = text ? "text" + from : from;
    if (!sourceCues || sourceKey !== key) {
      notice("Reading the file…");
      const found = text ? sub.parse(await readText(file)) : await transcribe(from, me);
      if (me.stopped) return;
      sourceCues = found; sourceKey = key;
    }
    if (!sourceCues.length) return notice(text ? "No subtitles were found in this file." : "No speech was found in this file.", { error: true });
    cues = []; cuesLang = language(to).tt;
    const groups = sub.passages(sourceCues);
    for (const [i, group] of groups.entries()) {
      if (me.stopped) break;
      notice(`Translating ${i + 1} of ${groups.length}…`, { progress: i / groups.length });
      const out = await tt.translate(sub.flat(group), language(from).tt, language(to).tt, language(to).variant << 7);
      cues.push(...sub.fit(group, out));
    }
    sub.breathe(cues);
    renderCues();
    notice(me.stopped ? "Stopped. The part already translated is below." : "Done. Check the lines, then save.");
  } catch (err) { if (!me.stopped) { engine.dispose(); fail(err); } }
  finally {
    if (me.stopped && !cues.length) notice("Stopped.");
    job = null; busy = null; native?.keepAwake(false); subsUi(); render();
  }
};
$("stop").onclick = () => { if (job) { job.stopped = true; abort?.abort(); } };

const clock = s => new Date(s * 1000).toISOString().slice(11, 19);
function renderCues() {
  $("result").hidden = !cues.length;
  $("cues").replaceChildren(...cues.map(c => {
    const li = document.createElement("li");
    const time = document.createElement("button");
    time.type = "button"; time.className = "time"; time.dir = "ltr";
    time.textContent = `${clock(c.start)} → ${clock(c.end)}`;
    time.onclick = () => { if ($("video").src) { $("video").currentTime = c.start; $("video").play().catch(() => {}); } };
    const source = document.createElement("div"); source.className = "source"; source.dir = "auto"; source.textContent = c.source;
    const box = document.createElement("textarea"); box.dir = "auto"; box.rows = 2; box.value = c.text;
    box.oninput = () => { c.text = box.value.replace(/\n{2,}/g, "\n"); };
    li.append(time, source, box);
    return li;
  }));
}
$("video").addEventListener("loadedmetadata", () => $("video").classList.toggle("audio", !$("video").videoWidth));
$("video").addEventListener("timeupdate", () => {
  const t = $("video").currentTime;
  const now = cues.find(c => t >= c.start && t < c.end)?.text || "";
  if ($("caption").textContent !== now) $("caption").textContent = now;
});
$("replaceAll").onclick = () => {
  const a = $("find").value, b = $("replace").value;
  if (!a) return;
  let n = 0;
  for (const c of cues) { const parts = c.text.split(a); n += parts.length - 1; c.text = parts.join(b); }
  renderCues(); notice(`Replaced ${n} time${n === 1 ? "" : "s"}.`);
};

async function save(text, name, type) {
  if (native) {
    const bytes = new TextEncoder().encode(text);
    native.saveBegin();
    for (let o = 0; o < bytes.length; o += 0x60000) {
      let s = "";
      for (let i = o; i < Math.min(o + 0x60000, bytes.length); i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      native.saveChunk(btoa(s));
    }
    return native.saveEnd(name, type);
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
for (const b of document.querySelectorAll("[data-save]")) b.onclick = () => {
  const format = b.dataset.save;
  const name = `${file.name.replace(/\.[^.]*$/, "")}.${cuesLang}.${format}`;
  save(sub.write(cues.filter(c => c.text.trim()), format, $("both").checked), name, format === "vtt" ? "text/vtt" : "application/x-subrip");
};

// ---------- storage ----------
async function renderStored() {
  const rows = [];
  const row = (name, fn) => {
    const li = document.createElement("li"), s = document.createElement("span"), x = document.createElement("button");
    s.textContent = name; x.type = "button"; x.className = "pill small"; x.textContent = "Remove";
    x.onclick = async () => { if (busy) return; await fn(); renderStored(); offer(); };
    li.append(s, x); rows.push(li);
  };
  for (const code of await tt.stored()) {
    const name = LANGUAGES.find(l => l.tt === code)?.name.replace(/ \(.*/, "") || code;
    row(`${name}: translation`, async () => { tt.reset(); await tt.removeLanguage(code); });
  }
  for (const p of PACKS) {
    if (!(await store.isInstalled(p))) continue;
    row(`${p.langs.map(c => langName(c, "en").local).join(", ")}: speech (${Math.round(packSize(p))} MB)`, async () => { engine.dispose(); await store.remove(p); });
  }
  if (!rows.length) { const li = document.createElement("li"); li.textContent = "Nothing is downloaded yet."; rows.push(li); }
  $("stored").replaceChildren(...rows);
}
$("openStorage").onclick = () => { renderStored(); $("storage").showModal(); };
$("closeStorage").onclick = () => $("storage").close();

// ---------- tabs and start ----------
function tab(name) {
  for (const [id, panel] of [["tabTalk", "talk"], ["tabSubs", "subs"]]) {
    $(id).setAttribute("aria-selected", String(panel === name));
    $(panel).hidden = panel !== name;
  }
  pref.set("tab", name);
}
$("tabTalk").onclick = () => tab("talk");
$("tabSubs").onclick = () => tab("subs");
window.vazhehStop = () => { if (recording) stopRecording(); };
window.vazhehBack = () => $("storage").open && ($("storage").close(), true);
window.vazhehSaveFailed = () => notice("The file could not be saved.", { error: true });

// threads need cross-origin isolation: on hosts that can't send the headers the service worker adds them
if (!native && location.protocol !== "chrome-extension:" && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(() => {
    let tried = false;
    try { tried = sessionStorage.getItem("vztr.iso") === "1"; sessionStorage.setItem("vztr.iso", "1"); } catch { tried = true; }
    if (!self.crossOriginIsolated && !tried) location.reload();
  }).catch(err => console.warn(err));
}
tab(pref.get("tab", "talk"));
face(); render(); subsUi(); offer();
