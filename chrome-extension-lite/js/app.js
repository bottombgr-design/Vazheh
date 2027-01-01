import { PACKS, BASE_PACK, packSize, langName, baseCode } from "./catalog.js";
import { viewWords, parseList } from "./correct.js";
import * as store from "./store.js";
import { Engine } from "./engine.js";
import { openMic, join, wav } from "./audio.js";
import { openMedia, split, PART_SECONDS } from "./media.js";
import * as progress from "./progress.js";
import { hasServer } from "./server.js";
import { createOrb } from "./orb.js";
import { STRINGS } from "./i18n.js";

const $ = id => document.getElementById(id);
const pref = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("vazheh." + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("vazheh." + k, JSON.stringify(v)); } catch {} },
};

let ui = pref.get("ui", (navigator.language || "").startsWith("fa") ? "fa" : "en");
let choice = pref.get("lang", "auto");
let lastDetected = pref.get("detected", "fa");
let segments = pref.get("segments", []);  // one per recording / file: {words, lang}
let installed = new Set();
let phase = "boot";  // boot | setup | idle | starting | recording | working
let statusKey = ["preparing"], recorder = null, lastAudio = null, audioSegment = null;
let job = null;       // the file being prepared: {file, lang, duration, chunks, updated}
let run = null;       // while it is being processed: {stopped, engines}
let jobFile = null;   // the File behind `job`, when we still have it
const downloads = new Map();  // pack id -> {abort, progress}
const engine = new Engine();
const orb = createOrb($("orb"));

const num = v => v.toLocaleString(ui === "fa" ? "fa-IR" : "en-US", { maximumFractionDigits: 0, useGrouping: false });
const t = (key, vars = {}) => STRINGS[ui][key].replace(/\{(\w+)\}/g, (_, k) => k === "msg" ? STRINGS[ui][vars[k]] ?? vars[k] : vars[k]);  // modules throw string keys
function status(key, vars, isError = false) {
  statusKey = [key, vars, isError];
  const shown = { ...vars };
  if (shown.pct !== undefined) shown.pct = num(shown.pct);
  if (shown.code) shown.lang = langName(shown.code, ui).local;
  $("status").textContent = t(key, shown);
  $("status").classList.toggle("error", isError);
}
const fail = (key, vars) => status(key, vars, true);

// ---------- language choice ----------
const packFor = code => {
  if (baseCode(code) === "fa" && installed.has("fa")) return PACKS.find(p => p.id === "fa");
  if (BASE_PACK.langs.includes(baseCode(code))) return BASE_PACK;
  return PACKS.find(p => installed.has(p.id) && p.langs.includes(code));
};
const extraLangs = () => [...new Set(PACKS.filter(p => !p.base && installed.has(p.id)).flatMap(p => p.langs))]
  .filter(c => !BASE_PACK.langs.includes(c));
const candidates = () => [...new Set([...BASE_PACK.langs, ...extraLangs()].map(baseCode))].join(",");
// a detected plain code ("ku") -> the pack's own code ("ku-Kurmanji")
const exact = code => [...BASE_PACK.langs, ...extraLangs()].find(c => c === code || baseCode(c) === code) || "en";

const langLabel = code => code === "auto" ? t("auto") : langName(code, ui).native;
function renderLangs() {
  const codes = ["fa", "en"];  // the browser cannot detect the language by itself
  if (!codes.includes(choice)) choice = "fa";
  const locked = !["idle", "setup"].includes(phase);
  $("spoken").replaceChildren(...codes.map(code => {
    const b = document.createElement("button");
    b.type = "button"; b.setAttribute("role", "radio"); b.disabled = locked;
    b.setAttribute("aria-checked", String(code === choice));
    b.textContent = langLabel(code);
    if (code === "auto") { const s = document.createElement("small"); s.textContent = t("autoLabel"); b.append(s); }
    b.onclick = () => { choice = code; pref.set("lang", code); renderLangs(); };
    return b;
  }));
  for (const b of document.querySelectorAll("[data-ui]")) b.setAttribute("aria-pressed", String(b.dataset.ui === ui));
}

// ---------- screen state ----------
function setPhase(next) {
  phase = next;
  window.Android?.keepAwake(next === "recording" || next === "working");
  const rec = $("record");
  rec.classList.toggle("recording", next === "recording");
  rec.querySelector("span").textContent = next === "recording" ? t("stop")
    : next === "setup" ? (downloads.has("en-fa") ? t("cancel") : t("download", { mb: num(packSize(BASE_PACK)) })) : t("record");
  rec.dataset.icon = next === "recording" ? "stop" : next === "setup" ? (downloads.has("en-fa") ? "close" : "download") : "mic";
  rec.disabled = !["idle", "setup", "recording"].includes(next);
  $("filebtn").disabled = next !== "idle";
  $("renew").disabled = !["idle", "setup"].includes(next);
  $("hint").hidden = next !== "setup";
  if (next === "idle") orb.set("idle");
  renderLangs();
  renderTranscript();
  renderJob();
}

// ---------- transcript ----------
let open = [], follow = true;
const current = () => segments[segments.length - 1];
const view = words => viewWords(words, { tidyOn: pref.get("tidy", false), list: parseList(pref.get("list", "")) });
function textOf(words) {
  return view(words).reduce((s, w) => s + (/^\n+$/.test(w.text) ? w.text : (s && !s.endsWith("\n") && !w.join ? " " : "") + w.text), "");
}
const allText = (list = segments) => list.map(s => textOf(s.words)).filter(Boolean).join("\n\n");

function renderTranscript() {
  const out = $("out"), nodes = [];
  segments.forEach((seg, si) => {
    const live = si === segments.length - 1 ? open : [];
    const words = [...view(seg.words).map(w => [w, false]), ...view(live).map(w => [w, true])];
    if (!words.length) return;
    let p;
    const para = () => { p = document.createElement("p"); p.dir = "auto"; p.lang = baseCode(seg.lang); nodes.push(p); };
    para();
    for (const [w, partial] of words) {
      if (pref.get("times", false) && !p.childNodes.length && !partial && !/^\n+$/.test(w.text)) {
        const at = document.createElement("button"); at.type = "button"; at.className = "stamp"; at.dir = "ltr";
        at.textContent = new Date(w.start * 1000).toISOString().slice(11, 19);
        if (si === audioSegment) at.onclick = () => seek(w.start); else at.disabled = true;
        p.append(at);
      }
      if (/^\n+$/.test(w.text)) { para(); continue; }
      if (p.childNodes.length && !w.join) p.append(" ");
      const playable = !partial && si === audioSegment;
      const editable = !partial && $("editing").checked;
      const el = document.createElement(playable || editable ? "button" : "span");
      el.textContent = w.text;
      if (partial) el.className = "partial";
      if (playable) {
        el.type = "button"; el.className = "word"; el.dataset.t = w.start;
        el.title = t("playFrom", { word: w.text });
        el.onclick = () => seek(w.start);
      }
      if (w.changed) el.classList.add("changed");
      if (editable) {
        el.type = "button"; el.classList.add("word");
        el.onclick = () => { if (playable) seek(w.start); offerEdit(w, el); };
      }
      p.append(el);
    }
  });
  const empty = !nodes.length;
  if (empty) { const e = document.createElement("p"); e.className = "empty"; e.textContent = t("empty"); nodes.push(e); }
  out.replaceChildren(...nodes);
  hideChip();
  if (follow) out.scrollTop = out.scrollHeight;
  const has = segments.some(s => s.words.length), busy = phase === "recording" || phase === "working" || phase === "starting";
  $("clear").disabled = !has || busy;
  $("restore").disabled = !has || busy;
  $("extract").disabled = (!has && !lastAudio) || busy;
  if ($("extract").disabled) toggle("extract", false);
  for (const b of $("extractMenu").children) b.disabled = b.dataset.x === "audio" ? !lastAudio : !has;
  $("extractMenu").querySelector('[data-x="share"]').hidden = !navigator.share && !window.Android;
  wordEls = [...out.querySelectorAll(".word")]; nowEl = null;
}
let wordEls = [], nowEl = null;
let chosen = null;
function hideChip() { $("editChip").hidden = true; chosen?.el.classList.remove("chosen"); chosen = null; }
function offerEdit(w, el) {
  hideChip();
  chosen = { w, el }; el.classList.add("chosen");
  $("editChip").textContent = t("editThis", { word: w.text });
  $("editChip").hidden = false;
}
$("editChip").onclick = () => { const c = chosen; if (!c) return; $("player").pause(); hideChip(); editWord(c.w, c.el); };
function seek(time) { $("player").currentTime = time; $("player").play().catch(() => {}); }
$("out").addEventListener("scroll", () => { const o = $("out"); follow = o.scrollTop + o.clientHeight >= o.scrollHeight - 40; });
const save = () => pref.set("segments", segments.filter(s => s.words.length));

engine.onEvents = events => {
  const seg = current();
  if (!seg) return;
  for (const e of events) {
    if (e.type === "commit") { seg.words.push(...e.words); open = []; }
    else if (e.type === "replace") { seg.words = e.words; open = []; }
    else if (e.type === "partial") open = [...e.open, ...e.tail];
  }
  renderTranscript();
};
engine.onError = msg => { if (!run) { fail("errGeneric", { msg }); abortRecording(); } };

// audio or video: a recording, or the opened file (shown as soon as it is chosen)
function setAudio(pcm) {
  const pl = $("player");
  pl.pause();
  if (pl.src) URL.revokeObjectURL(pl.src);
  lastAudio = pcm;
  $("playerNote").hidden = true;
  pl.classList.toggle("audio", !(pcm?.type || "").startsWith("video/"));
  if (pcm) pl.src = URL.createObjectURL(pcm instanceof Blob ? pcm : wav(pcm)); else pl.removeAttribute("src");
  pl.load();
  $("media").hidden = !pcm;
  audioSegment = pcm ? segments.length - 1 : null;
}
$("player").addEventListener("loadedmetadata", () => {
  const pl = $("player");
  pl.classList.toggle("audio", !pl.videoWidth);  // a video container without picture, or the reverse
});
$("player").addEventListener("error", () => { if ($("player").getAttribute("src")) $("playerNote").hidden = false; });
$("player").addEventListener("play", () => { if (phase === "idle") orb.set("working"); });
for (const type of ["pause", "ended", "emptied"]) $("player").addEventListener(type, () => { if (phase === "idle") orb.set("idle"); });
$("player").addEventListener("timeupdate", () => {
  const time = $("player").currentTime;
  let lo = 0, hi = wordEls.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; +wordEls[mid].dataset.t <= time ? lo = mid + 1 : hi = mid; }
  const now = wordEls[lo - 1] || null;
  if (now !== nowEl) { nowEl?.classList.remove("now"); now?.classList.add("now"); nowEl = now; }
});

// ---------- recording ----------
function newSegment(lang) {
  if (current() && !current().words.length) segments.pop();
  segments.push({ lang, words: [] });
  open = []; follow = true; audioSegment = null;
}

async function prepare(code) {
  const pack = packFor(code);
  const langs = await engine.load(pack);
  const lang = langs.find(l => l === code) || langs.find(l => baseCode(l) === baseCode(code));
  if (!lang) throw new Error("no model for " + code);
  return lang;
}

async function startRecording() {
  if (choice === "auto") choice = "fa";
  setPhase("starting"); status("preparing"); orb.set("loading");
  const r = recorder = { chunks: [], length: 0, peak: 0, lang: null, detecting: false, nextCheck: 2.5 * 16000, warned: false };
  try {
    await engine.start();
    if (choice !== "auto") r.lang = await prepare(choice);
    else await engine.load(packFor(lastDetected) || BASE_PACK);  // warm up while the first words arrive
    if (r.lang) await engine.startSession(r.lang);
    setAudio(null); hideFinishedJob();
    newSegment(r.lang || lastDetected);
    r.mic = await openMic(chunk => onChunk(r, chunk));
    r.started = !!r.lang;
    setPhase("recording"); orb.set("listening");
    r.lang ? status("listeningIn", { code: r.lang }) : status("detecting");
  } catch (err) {
    recorder = null; setPhase("idle"); micError(err);
  }
}

function micError(err) {
  if (err.name === "NotAllowedError" || err.name === "SecurityError") fail(window.Android ? "errMicDeniedApp" : "errMicDenied");
  else if (err.name === "NotReadableError") fail("errGeneric", { msg: err.message });
  else if (err.name === "NotFoundError") fail("errMicNone");
  else if (err.name === "NotSupportedError") fail("errMicInsecure");
  else fail("errGeneric", { msg: err.message });
}

function onChunk(r, chunk) {
  if (recorder !== r) return;
  orb.feed(chunk);
  for (const v of chunk) r.peak = Math.max(r.peak, Math.abs(v));
  r.chunks.push(chunk.slice()); r.length += chunk.length;
  if (!r.warned && r.length > 3 * 16000 && r.peak < 0.001) { r.warned = true; fail("silentMic"); }
  if (r.started) engine.push(chunk);
  else if (!r.detecting && r.length >= r.nextCheck) r.detecting = detectLive(r).catch(err => fail("errGeneric", { msg: err.message }));
}

// Auto mode: hold the audio until the language is clear, then recognize everything from the beginning.
async function detectLive(r) {
  try {
    const found = await engine.detect(join(r.chunks), candidates());
    r.nextCheck = r.length + 16000;
    if (recorder !== r || r.stopping) return;
    if (found.lang && (found.p >= 0.75 || r.length > 7 * 16000)) await beginSession(r, exact(found.lang));
  } finally { r.detecting = false; }
}

async function beginSession(r, code) {
  r.lang = await prepare(code);
  lastDetected = r.lang; pref.set("detected", r.lang);
  current().lang = r.lang;
  await engine.startSession(r.lang);
  const backlog = join(r.chunks);
  for (let o = 0; o < backlog.length; o += 8000) engine.push(backlog.slice(o, o + 8000));
  r.started = true;  // from here on, chunks go straight to the engine
  if (recorder === r && !r.stopping) status("listeningIn", { code: r.lang });
}

async function stopRecording() {
  const r = recorder;
  if (!r || r.stopping) return;
  r.stopping = true;
  r.mic.close();
  setPhase("working"); orb.set("working"); status("finishing");
  try {
    await r.detecting;
    if (!r.started && r.length > 8000) {
      const found = await engine.detect(join(r.chunks), candidates());
      if (found.lang) await beginSession(r, exact(found.lang));
    }
    if (r.started) await engine.stop();
    open = [];
    const heard = current()?.words.length;
    if (r.length) setAudio(join(r.chunks));
    heard ? status("done") : fail("noSpeech");
    save();
  } catch (err) { fail("errGeneric", { msg: err.message }); }
  recorder = null;
  setPhase("idle");
}

function abortRecording() {
  recorder?.mic?.close();
  recorder = null; open = [];
  if (phase !== "setup") setPhase("idle");
}

// ---------- files ----------
const fingerprint = f => ({ name: f.name, size: f.size, modified: f.lastModified });
const sameFile = (f, j) => f.name === j.file.name && f.size === j.file.size && f.lastModified === j.file.modified;
const finished = j => j.chunks.every(c => c.state === "done");
const part = (j, c) => c.state === "done" ? 1 : c.progress || 0;
const fraction = j => Math.min(1, j.chunks.reduce((s, c) => s + part(j, c) * (c.end - c.start), 0) / j.duration);
const clock = s => {
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
const percent = v => `${num(Math.floor(v * 100))}${ui === "fa" ? "٪" : "%"}`;

function planChunks(duration, seconds) {
  const n = Math.max(1, Math.ceil(duration / seconds));
  return Array.from({ length: n }, (_, i) => ({ start: i * seconds, end: Math.min(duration, (i + 1) * seconds), state: "queued" }));
}

// the transcript entry that belongs to this file, filled with the finished parts in order
function showJobSegment() {
  if (!job) return;
  const key = `${job.file.name}|${job.file.size}|${job.file.modified}`;
  let i = segments.findIndex(s => s.job === key);
  if (i < 0 || i !== segments.length - 1) {
    if (i >= 0) segments.splice(i, 1);
    newSegment(job.lang || lastDetected); current().job = key; i = segments.length - 1;
  }
  current().lang = job.lang || lastDetected;
  current().words = job.chunks.flatMap(c => c.state === "done" ? c.words : []);
  audioSegment = lastAudio ? i : null;
  save(); renderTranscript();
}

function hideFinishedJob() {
  if (job && !run && finished(job)) { job = jobFile = null; renderJob(); }
}

const showParts = (open = pref.get("partsOpen", false)) => {
  $("partsToggle").setAttribute("aria-expanded", String(open));
  $("chunkList").hidden = !open;
  $("partsLabel").textContent = t("partsTitle", { n: num(job?.chunks.length || 0) });
};
$("partsToggle").onclick = () => { pref.set("partsOpen", $("chunkList").hidden); showParts(); };

// cards are created once and then only updated, so long files stay smooth
function renderJob() {
  $("fileProgress").hidden = !job;
  if (!job) { $("chunkList").replaceChildren(); return; }
  const done = job.chunks.filter(c => c.state === "done").length, total = job.chunks.length, f = fraction(job);
  $("projectName").textContent = job.file.name;
  $("projectPct").textContent = percent(f);
  $("projectBar").value = f;
  let info = t("partsDone", { done: num(done), total: num(total) });
  if (run?.eta !== undefined && done < total) info += " · " + t("eta", { time: clock(run.eta) });
  $("projectInfo").textContent = info;
  $("resume").hidden = finished(job) || phase === "setup";
  $("resume").textContent = run ? t("pause") : t("resume");
  $("resume").disabled = !run && phase !== "idle";
  $("clearProject").hidden = finished(job);  // finished parts are folded away instead of discarded
  $("clearProject").textContent = t("clearProgress");
  showParts();
  const list = $("chunkList");
  while (list.children.length > total) list.lastElementChild.remove();
  job.chunks.forEach((c, i) => {
    let card = list.children[i];
    if (!card) {
      card = document.createElement("article"); card.className = "chunk-card";
      card.innerHTML = '<header><strong></strong><button type="button" class="time" dir="ltr"></button><span></span></header><progress max="1" value="0"></progress><p dir="auto"></p>';
      list.append(card);
    }
    const p = part(job, c), text = c.state === "done" ? textOf(c.words) : "";
    const state = c.state === "done" ? percent(1) : c.state === "working" ? percent(p) : t(c.state === "error" ? "partError" : "queued");
    const sig = [ui, c.state, state, c.start, c.end, text.length, !!c.cleared].join("|");
    if (card.dataset.sig === sig) return;
    card.dataset.sig = sig; card.dataset.state = c.state;
    card.querySelector("strong").textContent = t("part", { n: num(i + 1) });
    const time = card.querySelector(".time");
    time.textContent = `${clock(c.start)} – ${clock(c.end)}`;
    time.onclick = () => lastAudio && seek(c.start);
    card.querySelector("span").textContent = state;
    card.querySelector("progress").value = p;
    const body = card.querySelector("p");
    body.textContent = c.state === "done" ? text || t(c.cleared ? "clearedPart" : "noSpeechPart") : "";
    body.classList.toggle("muted", !text);
  });
}

// How many copies of the engine share the work. With worker threads (PC) each copy gets several;
// without them (Android) one copy per two processor cores is the only way to use more than one.
function engineCount() {
  return 1;  // one browser recognizer at a time
  const forced = pref.get("engines", 0);
  if (forced) return forced;
  const cores = navigator.hardwareConcurrency || 2, memory = navigator.deviceMemory || 4;
  if (self.crossOriginIsolated) return memory >= 8 ? Math.min(3, Math.max(1, Math.floor(cores / 4))) : 1;
  return memory >= 4 ? Math.min(3, Math.max(1, Math.floor(cores / 2))) : 1;
}

async function detectLanguage(media) {
  const heard = [];
  let best = null;
  const it = media.parts(30);
  try {
    for await (const { pcm } of it) {
      heard.push(pcm);
      const found = await engine.detect(join(heard), candidates());
      best = found.lang || best;
      if (found.lang && (found.p >= 0.65 || heard.length >= 4)) return exact(found.lang);
      if (heard.length >= 10) break;
    }
  } finally { await it.return(); }
  if (best) return exact(best);  // a short file ends before the detector is sure: take its best guess
  throw new Error(t("noLanguage"));
}

async function pauseJob() {
  if (!run) return;
  run.stopped = true;
  for (const e of run.engines) e.dispose("paused");
  await run.over;
}

// one file job at a time, also across tabs: two would overwrite each other's saved progress
function openFile(file) {
  if (!navigator.locks) return runFile(file);
  return navigator.locks.request("vazheh-job", { ifAvailable: true }, lock => lock ? runFile(file) : fail("busy"));
}

async function runFile(file) {
  if (phase !== "idle") return fail("busy");
  dropUndo();
  if (choice === "auto") choice = "fa";
  const resuming = !!job && sameFile(file, job) && !finished(job);
  if (job && !resuming && !finished(job) && !confirm(t("replaceJob", { name: job.file.name }))) return;
  let over;
  const me = run = { stopped: false, engines: [engine], over: new Promise(r => over = r) };
  let media, wake;
  setPhase("working"); orb.set("working"); status("decoding");
  try {
    setAudio(file);  // the player is usable right away
    if (!resuming) {
      await progress.clear();
      job = null; renderJob();
    }
    jobFile = file;
    navigator.wakeLock?.request("screen").then(l => wake = l).catch(() => {});
    navigator.storage?.persist?.().catch(() => {});
    media = await openMedia(file);
    await engine.start();
    if (!resuming) {
      job = { version: 2, file: fingerprint(file), lang: null, duration: media.duration,
              partSeconds: PART_SECONDS, chunks: planChunks(media.duration, PART_SECONDS) };
      renderJob();
      progress.source("put", file).catch(err => console.warn("the file copy for resuming could not be kept:", err));
    }
    job.lang ||= choice === "auto" ? await detectLanguage(media) : await prepare(choice);
    if (me.stopped) return;
    lastDetected = job.lang; pref.set("detected", job.lang);
    showJobSegment(); await progress.save(job);
    await processParts(me, media);
    if (!me.stopped) {
      status(current()?.words.length ? "done" : "noSpeech");
      await progress.clear();  // 100 %: nothing left to resume
    }
  } catch (err) {
    if (!me.stopped) {
      console.warn(err);
      if (job) { for (const c of job.chunks) if (c.state === "working") { c.state = "error"; c.progress = 0; } }
      if (job?.lang) await progress.save(job);
      else { job = null; await progress.clear(); }
      fail("errGeneric", { msg: err.message });
    }
  } finally {
    if (me.stopped) {
      if (job) for (const c of job.chunks) if (c.state !== "done") { c.state = "queued"; c.progress = 0; }
      if (job?.lang) await progress.save(job);
      else job = null;
      status("paused");
    }
    for (const e of me.engines) if (e !== engine) e.dispose();
    media?.close();
    wake?.release().catch(() => {});
    run = null; setPhase("idle"); over();
  }
}

// reads the file part by part and hands each part to the next free engine
async function processParts(me, media) {
  const parts = media.parts(job.partSeconds || 30);  // jobs saved by the earlier version used 30 s
  let reading = Promise.resolve(), count = 0;
  const nextPart = () => reading = reading.then(async () => {
    for (;;) {
      if (me.stopped) return null;
      const { value, done } = await parts.next();
      if (done) return null;
      count = value.index + 1;
      if (job.chunks[value.index]?.state !== "done") return value;  // already prepared earlier: skip
    }
  });
  const already = fraction(job) * job.duration, began = performance.now();
  let painted = 0;
  const paint = force => {
    const now = performance.now();
    if (!force && now - painted < 200) return;
    painted = now;
    const made = fraction(job) * job.duration - already;
    if (made > 5) me.eta = (job.duration - already - made) * (now - began) / 1000 / made;
    status("transcribing", { pct: Math.floor(fraction(job) * 100) });
    renderJob();
  };

  const n = engineCount();
  if (n > 1) {
    const threads = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / n)));
    engine.dispose();
    engine.threads = threads;
    for (let i = 1; i < n; i++) me.engines.push(new Engine(threads));
  }

  // one piece of a part on one engine; a crashed engine is restarted once
  const recognise = async (worker, pcm, onProgress) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await worker.load(packFor(job.lang));
        return await worker.file(pcm.slice(), job.lang, onProgress);
      } catch (err) {
        if (me.stopped || attempt === 2) throw err;
        console.warn("engine restarted:", err);
        worker.dispose();
      }
    }
  };

  try {
    // a phone may not have room for every copy: keep the ones that start
    const started = await Promise.allSettled(me.engines.map(e => e.load(packFor(job.lang))));
    if (started[0].status === "rejected") throw started[0].reason;
    me.engines = me.engines.filter((e, i) => started[i].status === "fulfilled" || (e.dispose(), false));

    for (let value; (value = await nextPart());) {
      const { index, start, pcm } = value;
      const chunk = job.chunks[index] ||= {};
      Object.assign(chunk, { start: start / 16000, end: (start + pcm.length) / 16000, state: "working", progress: 0 });
      paint(true);
      const pieces = split(pcm, me.engines.length), done = pieces.map(() => 0);
      const results = await Promise.allSettled(pieces.map((piece, i) => recognise(me.engines[i], piece.pcm, p => {
        done[i] = p * piece.pcm.length;
        chunk.progress = done.reduce((a, b) => a + b, 0) / pcm.length;
        paint();
      })));
      if (me.stopped) return;
      const failed = results.find(r => r.status === "rejected");
      if (failed) { chunk.state = "error"; throw failed.reason; }
      const words = results.flatMap((r, i) => {
        for (const w of r.value) { w.start += chunk.start + pieces[i].offset; w.end += chunk.start + pieces[i].offset; }
        return r.value;
      });
      Object.assign(chunk, { state: "done", words, progress: 1 });
      showJobSegment(); paint(true);
      await progress.save(job);
    }
    if (me.stopped) return;
    // the real length can differ a little from what the file's header promised
    job.chunks.length = Math.max(count, 1);
    for (const c of job.chunks) if (c.state !== "done") throw new Error(t("endedEarly"));
    job.duration = job.chunks.at(-1).end;
    paint(true);
  } finally {
    await reading.catch(() => {});
    await parts.return();
    if (n > 1) { engine.dispose(); engine.threads = undefined; }
  }
}

// ---------- language packs ----------
async function refreshInstalled() {
  installed = new Set([BASE_PACK.id]);  // nothing to download
}

async function download(pack) {
  if (downloads.has(pack.id)) return;
  const d = { abort: new AbortController(), progress: 0 };
  downloads.set(pack.id, d);
  const base = pack.base;
  if (base) { setPhase("setup"); orb.set("loading", 0); status("downloading", { pct: 0 }); } else renderPacks();
  let shown = -1;
  try {
    await store.install(pack, p => {
      d.progress = p;
      const pct = Math.floor(p * 100);
      if (pct === shown) return;
      shown = pct;
      if (base) { orb.set("loading", p); status("downloading", { pct }); }
      else updateRow(pack.id);
    }, d.abort.signal);
    downloads.delete(pack.id);
    await refreshInstalled();
    if (base) { status("ready"); setPhase("idle"); }
  } catch (err) {
    downloads.delete(pack.id);
    if (base) { setPhase("setup"); orb.set("idle"); }
    if (!d.abort.signal.aborted) {
      console.warn(err);
      base ? fail("errDownload") : ($("packError").textContent = t("errDownload"));
    } else if (base) status("ready");
  }
  renderPacks(); renderLangs();
}

function packTitle(pack) {
  const names = pack.langs.map(c => langName(c, ui));
  return {
    native: names.map(n => n.native).join(" · "),
    local: names.map(n => n.local).join(ui === "fa" ? "، " : ", "),
    search: pack.langs.map(c => [c, ...["en", "fa"].map(l => langName(c, l).local), langName(c, ui).native].join(" ")).join(" ").toLowerCase(),
  };
}

function packRow(pack) {
  const title = packTitle(pack), li = document.createElement("li");
  li.id = "pack-" + pack.id;
  const info = document.createElement("div");
  const h = document.createElement("strong"); h.textContent = title.native;
  const s = document.createElement("small");
  s.textContent = `${title.local} · ${num(packSize(pack))} ${ui === "fa" ? "مگابایت" : "MB"}`;
  info.append(h, s);
  if (pack.note) { const n = document.createElement("small"); n.textContent = t(pack.note); info.append(n); }
  const button = document.createElement("button");
  button.type = "button"; button.className = "pill small";
  const d = downloads.get(pack.id);
  if (pack.base) { button.textContent = t("builtIn"); button.disabled = true; }
  else if (d) {
    button.textContent = `${t("cancelWord")} · ${num(Math.floor(d.progress * 100))}${ui === "fa" ? "٪" : "%"}`;
    button.onclick = () => d.abort.abort();
    const bar = document.createElement("progress"); bar.max = 1; bar.value = d.progress;
    bar.setAttribute("aria-label", title.native);
    info.append(bar);
  } else if (installed.has(pack.id)) {
    button.textContent = t("remove");
    let armed = 0;
    button.onclick = async () => {
      if (!armed) { armed = setTimeout(() => { armed = 0; button.textContent = t("remove"); }, 3000); button.textContent = t("confirmRemove"); return; }
      clearTimeout(armed);
      if (phase !== "idle") { $("packError").textContent = t("busy"); return; }
      await store.remove(pack); engine.forget(pack);
      await refreshInstalled(); renderPacks(); renderLangs();
    };
  } else {
    button.textContent = t("get"); button.classList.add("primary");
    button.onclick = () => { $("packError").textContent = ""; download(pack); };
  }
  button.setAttribute("aria-label", `${button.textContent} — ${title.local}`);
  li.append(info, button);
  return li;
}

function updateRow(id) {
  const old = $("pack-" + id);
  if (!old) return;
  const d = downloads.get(id), bar = old.querySelector("progress"), btn = old.querySelector("button");
  if (!d || !bar) return;
  bar.value = d.progress;
  btn.textContent = `${t("cancelWord")} · ${num(Math.floor(d.progress * 100))}${ui === "fa" ? "٪" : "%"}`;
}

function renderPacks() {
  const q = $("search").value.trim().toLowerCase();
  const list = PACKS.filter(p => !q || packTitle(p).search.includes(q));
  const have = list.filter(p => p.base || installed.has(p.id)), rest = list.filter(p => !p.base && !installed.has(p.id));
  $("installed").replaceChildren(...have.map(packRow));
  $("available").replaceChildren(...rest.map(packRow));
  $("installedTitle").hidden = !have.length;
  $("availableTitle").hidden = !rest.length;
  $("noMatch").hidden = !!list.length;
}

// ---------- export ----------
const native = window.Android;
async function downloadBlob(blob, name) {
  if (native) {  // the Android app asks where to save
    const bytes = new Uint8Array(await blob.arrayBuffer());
    native.saveBegin();
    for (let o = 0; o < bytes.length; o += 0x60000) {
      let s = "";
      for (let i = o; i < Math.min(o + 0x60000, bytes.length); i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      native.saveChunk(btoa(s));
    }
    native.saveEnd(name, blob.type.split(";")[0]);
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");

function subtitles(list = segments) {
  const time = s => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace(".", ",");
  const cues = [];
  let offset = 0;
  for (const seg of list) {
    let cue = [], last = 0;
    const flush = () => { if (cue.length) cues.push([offset + cue[0].start, offset + cue.at(-1).end, textOf(cue)]); cue = []; };
    for (const w of seg.words) {
      if (/^\n+$/.test(w.text)) { flush(); continue; }
      if (cue.length && (w.start - cue.at(-1).end > 0.8 || w.end - cue[0].start > 6 || textOf(cue).length > 70)) flush();
      cue.push(w); last = w.end;
    }
    flush();
    offset += last;
  }
  return cues.map(([a, b, text], i) => `${i + 1}\n${time(a)} --> ${time(b)}\n${text}\n`).join("\n");
}

let undoTimer, removed = null;
function dropUndo() { clearTimeout(undoTimer); removed = null; $("toast").hidden = true; }
// Clear takes the text off the screen. It is kept in Recent first; audio and file progress stay.
function clearAll() {
  if (!remember() && !confirm(t("recentFull"))) return;
  const parts = (job?.chunks || []).filter(c => c.state === "done").map(c => [c, c.words, c.cleared]);
  removed = { segments, audioSegment, project, parts };
  for (const [c] of parts) { c.words = []; c.cleared = true; }
  if (job && !finished(job)) progress.save(job);
  setProject(newId());  // what comes next is a new entry in Recent
  segments = []; open = []; audioSegment = null; hideFinishedJob(); save(); renderTranscript(); renderJob(); renderRecent();
  $("toast").hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(dropUndo, 6000);
}
$("undo").onclick = () => {
  if (!removed || phase !== "idle") return;
  segments = [...removed.segments, ...segments];
  audioSegment = removed.audioSegment;
  setProject(removed.project);
  for (const [c, words, cleared] of removed.parts) { c.words = words; c.cleared = cleared; }
  if (job && !finished(job) && removed.parts.length) progress.save(job);
  dropUndo(); save(); renderTranscript(); renderJob(); renderRecent();
};

// ---------- projects ----------
const recents = () => pref.get("recent", []);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
let project = pref.get("project", null) || newId();
const setProject = id => { project = id; pref.set("project", id); };
setProject(project);
function titleOf(list) {
  const file = list.find(s => s.job)?.job.split("|")[0];
  if (file) return file;
  const text = allText(list).replace(/\s+/g, " ");
  return text.length > 40 ? text.slice(0, 40).trim() + "…" : text;
}
function remember() {
  const kept = segments.filter(s => s.words.length).map(s => ({ lang: s.lang, ...(s.job ? { job: s.job } : {}), words: s.words.map(({ src, ...w }) => w) }));
  if (!kept.length) return true;
  const list = [{ id: project, at: Date.now(), title: titleOf(kept), segments: kept }, ...recents().filter(e => e.id !== project)].slice(0, 5);
  // very long projects may not all fit in the app's storage: the oldest make room
  while (list.length) {
    try { localStorage.setItem("vazheh.recent", JSON.stringify(list)); return true; }
    catch { if (list.length === 1) return false; list.pop(); }
  }
}
async function renew() {
  if (!["idle", "setup"].includes(phase)) return fail("busy");
  if (job && !finished(job) && !confirm(t("replaceJob", { name: job.file.name }))) return;
  if (!remember() && !confirm(t("recentFull"))) return;
  dropUndo(); history.length = 0; setProject(newId());
  segments = []; open = []; job = jobFile = null; follow = true;
  setAudio(null); save(); $("undoEdit").disabled = true;
  await progress.clear();
  renderJob(); renderTranscript(); orb.set("idle"); status("renewed");
  scrollTo(0, 0);
}
function renderRecent() {
  const list = recents();
  const rows = list.map(project => {
    const li = document.createElement("li");
    const name = document.createElement("strong"); name.className = "title"; name.dir = "auto";
    name.textContent = project.title || titleOf(project.segments);
    const when = document.createElement("small");
    when.textContent = new Date(project.at).toLocaleString(ui === "fa" ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short" });
    const text = document.createElement("p"); text.dir = "auto"; text.textContent = allText(project.segments);
    const more = document.createElement("button"); more.type = "button"; more.className = "pill small primary"; more.textContent = t("extract");
    const x = document.createElement("div"); x.className = "x"; x.hidden = true;
    for (const kind of ["copy", "share", "txt", "srt", "vtt", "json"]) {
      if (kind === "share" && !navigator.share && !window.Android) continue;
      const b = document.createElement("button"); b.type = "button"; b.className = "pill small";
      b.textContent = $("extractMenu").querySelector(`[data-x="${kind}"]`).textContent;
      b.onclick = async () => { if (await extract(kind, project.segments) && kind === "copy") b.textContent = t("copied"); };
      x.append(b);
    }
    more.onclick = () => x.hidden = !x.hidden;
    li.append(name, when, text, more, x);
    return li;
  });
  if (!rows.length) { const li = document.createElement("li"); li.textContent = t("recentEmpty"); rows.push(li); }
  $("recentList").replaceChildren(...rows);
  for (const b of document.querySelectorAll(".clear-recent")) b.disabled = !list.length;
}

// ---------- extraction ----------
async function extract(kind, list = segments) {
  const save = (text, type, ext) => downloadBlob(new Blob([text], { type: type + ";charset=utf-8" }), `vazheh-${stamp()}.${ext}`);
  try {
    if (kind === "copy") { native ? native.copy(allText(list)) : await navigator.clipboard.writeText(allText(list)); status("copied"); }
    else if (kind === "share") native ? native.share(allText(list)) : await navigator.share({ text: allText(list) }).catch(() => {});
    else if (kind === "txt") await save(allText(list), "text/plain", "txt");
    else if (kind === "srt") await save(subtitles(list), "application/x-subrip", "srt");
    else if (kind === "vtt") await save("WEBVTT\n\n" + subtitles(list).replace(/(\d\d:\d\d:\d\d),(\d{3})/g, "$1.$2"), "text/vtt", "vtt");
    else if (kind === "json") await save(JSON.stringify({ version: 1, segments: list.map(s => ({ lang: s.lang,
      words: s.words.map(w => ({ start: w.start, end: w.end, recognised: w.text, text: w.fix ?? w.text })) })) }, null, 2), "application/json", "json");
    else if (kind === "audio" && lastAudio) await downloadBlob(lastAudio instanceof Blob ? lastAudio : wav(lastAudio),
      lastAudio instanceof File ? lastAudio.name : `vazheh-${stamp()}.wav`);
    return true;
  } catch (err) { fail("errGeneric", { msg: err.message }); return false; }
}

// ---------- menus and sheets ----------
const MENUS = { main: ["menuBtn", "mainMenu"], extract: ["extract", "extractMenu"] };
function toggle(name, show = $(MENUS[name][1]).hidden) {
  const [button, menu] = MENUS[name];
  $(menu).hidden = !show;
  $(button).setAttribute("aria-expanded", String(show));
}
const closeMenus = () => { toggle("main", false); toggle("extract", false); };
function openSheet(id, target) {
  closeMenus();
  $("packError").textContent = ""; renderPacks(); renderLangs(); renderRecent();
  $(id).showModal();
  $(id).querySelector(".sheet-body").scrollTop = 0;
  if (target) $(target).scrollIntoView({ block: "start" });
}

// ---------- Android app hooks ----------
window.vazhehStop = () => { if (phase === "recording") stopRecording(); };
window.vazhehBack = () => {
  const menu = !$("mainMenu").hidden || !$("extractMenu").hidden;
  if (menu) { closeMenus(); return true; }
  const sheet = document.querySelector("dialog[open]");
  return !!sheet && (sheet.close(), true);
};
window.vazhehSaveFailed = () => fail("errSave");

// ---------- wiring ----------
function applyUi() {
  document.documentElement.lang = ui;
  document.documentElement.dir = ui === "fa" ? "rtl" : "ltr";
  document.title = ui === "fa" ? "واژه" : "Vazheh";
  for (const el of document.querySelectorAll("[data-t]:not(.word)")) if (STRINGS[ui][el.dataset.t]) el.textContent = t(el.dataset.t);
  $("search").placeholder = t("search"); $("search").setAttribute("aria-label", t("search"));
  $("menuBtn").setAttribute("aria-label", t("settings"));
  renderRecent();
  status(...statusKey);
  setPhase(phase); renderPacks();
}
$("record").onclick = () => {
  if (phase === "setup") return downloads.has("en-fa") ? downloads.get("en-fa").abort.abort() : download(BASE_PACK);
  if (phase === "recording") return stopRecording();
  if (phase === "idle") return startRecording();
};
$("filebtn").onclick = () => { closeMenus(); $("file").click(); };
$("file").onchange = () => { const f = $("file").files[0]; $("file").value = ""; if (f) openFile(f); };
$("resume").onclick = () => run ? pauseJob() : jobFile ? openFile(jobFile) : $("file").click();
$("clearProject").onclick = async () => {
  if (run) await pauseJob();
  await progress.clear();
  job = jobFile = null; renderJob(); status("ready");
};
$("menuBtn").onclick = () => { toggle("extract", false); toggle("main"); };
$("extract").onclick = () => { toggle("main", false); toggle("extract"); };
addEventListener("pointerdown", e => { if (!e.target.closest(".menu, #menuBtn, #extract")) closeMenus(); });
addEventListener("keydown", e => { if (e.key === "Escape") closeMenus(); });
for (const b of $("extractMenu").children) b.onclick = () => { closeMenus(); extract(b.dataset.x); };
$("renew").onclick = () => { closeMenus(); renew(); };
$("openRecent").onclick = () => openSheet("recent");
$("openSettings").onclick = () => openSheet("settings");
$("openLanguages").onclick = () => openSheet("settings", "langGroup");
for (const d of document.querySelectorAll("dialog")) {
  d.querySelector(".close").onclick = () => d.close();
  d.addEventListener("click", e => { if (e.target === d) d.close(); });
}
for (const b of document.querySelectorAll("[data-ui]")) b.onclick = () => { ui = b.dataset.ui; pref.set("ui", ui); applyUi(); };
for (const b of document.querySelectorAll(".clear-recent")) b.onclick = () => {
  if (!confirm(t("clearRecentAsk"))) return;
  pref.set("recent", []); renderRecent();
};
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openFile(f); });
$("search").oninput = () => { document.querySelector("#settings details").open = true; renderPacks(); };
$("clear").onclick = clearAll;

async function boot() {
  applyUi();
  const local = await hasServer();
  // Worker threads need cross-origin isolation; on hosts that can't send the headers the service worker adds them.
  // The local host sends them itself and must never be hidden behind a cached copy of an older version.
  if (local) {
    const regs = await navigator.serviceWorker?.getRegistrations().catch(() => []) || [];
    for (const r of regs) await r.unregister();
    for (const k of await caches.keys()) if (k.startsWith("vazheh-app-")) await caches.delete(k);
  } else if (!window.Android && location.protocol !== "chrome-extension:" && "serviceWorker" in navigator && isSecureContext) {
    try {
      await navigator.serviceWorker.register("sw.js");
      await navigator.serviceWorker.ready;
      let tried = false;
      try { tried = sessionStorage.getItem("vazheh.coi") === "1"; sessionStorage.setItem("vazheh.coi", "1"); } catch {}
      if (!self.crossOriginIsolated && !tried) return location.reload();
    } catch (err) { console.warn("offline support unavailable:", err); }
  }
    await refreshInstalled();
  status("ready");
  job = await progress.load().catch(() => null);
  setPhase(installed.has("en-fa") ? "idle" : "setup");
  if (job) {
    for (const c of job.chunks) if (c.state !== "done") { c.state = "queued"; c.progress = 0; }
    const saved = await progress.source("get").catch(() => null);
    if (saved && sameFile(saved, job)) { jobFile = saved; setAudio(saved); showJobSegment(); }
    renderJob(); status("paused");
  }
  renderPacks();
}
boot().catch(err => fail(isSecureContext ? "errGeneric" : "errMicInsecure", { msg: err.message }));

$("tidy").checked = pref.get("tidy", false);
$("tidy").onchange = () => { pref.set("tidy", $("tidy").checked); renderTranscript(); renderJob(); };

// ---------- corrections ----------
const history = [];
function editWord(w, el) {
  if (["recording", "working", "starting"].includes(phase)) return fail("busy");
  const input = document.createElement("input");
  input.className = "word-input"; input.value = w.text; input.dir = "auto";
  input.setAttribute("aria-label", t("editWord")); input.enterKeyHint = "done";
  const fit = () => input.size = Math.max(3, input.value.length + 1);
  fit(); input.oninput = fit;
  let over = false;
  const done = keep => {
    if (over) return;
    over = true;
    const next = input.value.trim();
    if (!keep || next === w.text) return renderTranscript();
    history.push(w.src.map(s => [s, s.fix]));
    w.src.forEach((s, i) => s.fix = i ? "" : next);
    corrected();
  };
  input.onkeydown = e => {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); done(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
  };
  input.onblur = () => done(true);
  el.replaceWith(input);
  input.focus(); input.select();
}
function corrected() { $("undoEdit").disabled = !history.length; save(); renderTranscript(); renderJob(); }
$("undoEdit").onclick = () => {
  for (const [w, fix] of history.pop() || []) fix === undefined ? delete w.fix : w.fix = fix;
  corrected();
};
$("restore").onclick = () => {
  if (!confirm(t("restoreAsk"))) return;
  for (const seg of segments) for (const w of seg.words) delete w.fix;
  history.length = 0; corrected();
};
$("editing").onchange = () => renderTranscript();
$("times").checked = pref.get("times", false);
$("times").onchange = () => { pref.set("times", $("times").checked); renderTranscript(); };
$("list").value = pref.get("list", "");
$("list").onchange = () => { pref.set("list", $("list").value); renderTranscript(); renderJob(); };
