// Subtitle files <-> cues, and translation by whole sentences that stays inside the original time frame.
const END = /[.!?…。！？؟۔।]["'”’»)\]]*$/;
const WIDE = /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/;  // scripts written without spaces

const seconds = s => s.trim().replace(",", ".").split(":").reduce((t, p) => t * 60 + Number(p), 0);
export function parse(text) {
  const cues = [];
  for (const block of text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const lines = block.split("\n");
    const at = lines.findIndex(l => l.includes("-->"));
    if (at < 0) continue;
    const [a, b] = lines[at].split("-->");
    const start = seconds(a), end = seconds(b.trim().split(/\s+/)[0]);
    const body = lines.slice(at + 1).join("\n").replace(/<[^>\n]*>/g, "").replace(/\{\\[^}]*\}/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
    if (body && end > start) cues.push({ start, end, text: body });
  }
  return cues.sort((p, q) => p.start - q.start);
}

const stamp = (s, mark) => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace(".", mark);
export function write(cues, format, original) {
  const mark = format === "vtt" ? "." : ",";
  // in a file, "<" must not start a tag
  const clean = t => format === "vtt" ? t.replace(/&/g, "&amp;").replace(/</g, "&lt;") : t;
  const body = cues.map((c, i) => `${i + 1}\n${stamp(c.start, mark)} --> ${stamp(c.end, mark)}\n${clean(c.text)}${original && c.source ? "\n" + clean(c.source) : ""}\n`).join("\n");
  return format === "vtt" ? "WEBVTT\n\n" + body : body;
}

// recognised words -> cues
export function fromWords(words) {
  const cues = [];
  let cue = [];
  const join = list => list.reduce((s, w) => s + (s && !w.join ? " " : "") + w.text, "");
  const flush = () => { if (cue.length) cues.push({ start: cue[0].start, end: Math.max(cue.at(-1).end, cue[0].start + 0.5), text: join(cue) }); cue = []; };
  for (const w of words) {
    if (/^\n+$/.test(w.text)) { flush(); continue; }
    if (cue.length && (w.start - cue.at(-1).end > 0.8 || w.end - cue[0].start > 6 || join(cue).length > 70)) flush();
    cue.push(w);
    if (END.test(w.text)) flush();
  }
  flush();
  return cues;
}

// cues that belong to one sentence are translated together
export function passages(cues, limit = 300) {
  const out = [];
  let group = [], length = 0;
  const flush = () => { if (group.length) out.push(group); group = []; length = 0; };
  for (const c of cues) {
    const prev = group.at(-1);
    if (prev && (c.start - prev.end > 2 || length + c.text.length > limit || /^[-–—♪\[(]/.test(c.text))) flush();
    group.push(c); length += c.text.length + 1;
    if (END.test(c.text) || /[\])♪]$/.test(c.text)) flush();
  }
  flush();
  return out;
}
export const flat = group => group.map(c => c.text.replace(/\n/g, " ")).join(WIDE.test(group[0].text) ? "" : " ").replace(/\s+/g, " ").trim();

function units(text) {
  if (!WIDE.test(text)) return text.split(/(?<=\s)/);
  const seg = new Intl.Segmenter(undefined, { granularity: "word" });
  const out = [];
  for (const { segment, isWordLike } of seg.segment(text)) {
    if (!isWordLike && out.length) out[out.length - 1] += segment; else out.push(segment);
  }
  return out;
}

// text -> n pieces whose lengths follow `weights`, preferring to cut after punctuation
export function share(text, weights) {
  const u = units(text), n = Math.min(weights.length, u.length);
  const total = weights.slice(0, n).reduce((a, b) => a + b, 0) || 1;
  const at = [0];
  for (const x of u) at.push(at.at(-1) + x.length);
  const cuts = [0];
  let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    acc += weights[i];
    const target = at.at(-1) * acc / total;
    let best = cuts.at(-1) + 1, score = Infinity;
    for (let j = cuts.at(-1) + 1; j <= u.length - (n - 1 - i); j++) {
      const mark = /[,;:.!?…،؛؟、。，！？]["'”’»]?\s*$/.test(u[j - 1]) ? 10 : 0;
      // a line should not end on "the", "de", "و" and the like
      const dangling = !mark && !WIDE.test(text) && u[j - 1].trim().length <= 3 ? 8 : 0;
      const s = Math.abs(at[j] - target) - mark + dangling;
      if (s < score) { score = s; best = j; }
    }
    cuts.push(best);
  }
  cuts.push(u.length);
  return cuts.slice(1).map((end, i) => u.slice(cuts[i], end).join("").trim());
}

const limitFor = text => WIDE.test(text) ? 20 : 42;
export function wrap(text) {
  if (text.length <= limitFor(text)) return text;
  return share(text, [1, 1]).join("\n");
}

// one translated passage -> cues covering the same times (and the same silences) as the originals
export function fit(group, translated) {
  const weights = group.map(c => c.text.length);
  const pieces = share(translated, weights);
  const slots = group.map(c => ({ start: c.start, end: c.end, source: c.text }));
  // fewer words than cues: join the last cues
  while (slots.length > Math.max(1, pieces.length)) {
    const last = slots.pop(), into = slots.at(-1);
    into.end = last.end; into.source += " " + last.source;
  }
  return slots.flatMap((slot, i) => {
    const text = pieces[i] || "";
    const parts = Math.ceil(text.length / (limitFor(text) * 2));
    if (parts <= 1) return [{ ...slot, text: wrap(text) }];
    // too long for two lines: show it in turns within the same time
    const split = share(text, Array(parts).fill(1)), length = split.join("").length;
    let t = slot.start;
    return split.map((p, k) => {
      const start = t;
      t = k === split.length - 1 ? slot.end : t + (slot.end - slot.start) * p.length / length;
      return { start, end: t, source: k ? "" : slot.source, text: wrap(p) };
    });
  });
}

// give quick readers time: lengthen a crowded cue into the silence after it
export function breathe(cues) {
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], need = c.text.replace(/\n/g, " ").length / 17;
    const room = i + 1 < cues.length ? cues[i + 1].start - 0.05 : c.end + 2;
    if (c.end - c.start < need) c.end = Math.max(c.end, Math.min(room, c.start + need));
  }
  return cues;
}
