// Corrections sit beside the recognised text (w.fix), never over it (w.text).
import { tidy } from "./persian.js";

export const parseList = text => new Map(text.split("\n").map(l => l.split("=").map(s => s.trim())).filter(p => p.length === 2 && p[0] && p[1]));

export function viewWords(words, { tidyOn, list }) {
  let out = [];
  for (const w of words) {
    const heard = w.fix === undefined ? list.get(w.text) : undefined;
    const text = w.fix ?? heard ?? w.text;
    if (text !== "") out.push({ ...w, text, src: [w], changed: text !== w.text });
  }
  return tidyOn ? tidy(out) : out;
}
