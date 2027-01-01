// Optional Persian tidy-up for display, copy and export. It returns new objects: the recognised words stay as they were.
const ZWNJ = "\u200c";
const FA = /^[\u0621-\u063a\u0641-\u064a\u067e\u0686\u0698\u06a9\u06af\u06cc]/;
const chars = s => s.replace(/[\u064a\u0649]/g, "\u06cc").replace(/\u0643/g, "\u06a9");  // Arabic yeh, kaf
const PREFIX = /^ن?می$/;
const SUFFIX = /^(ها|های|هایی|هایم|هایت|هایش|هایمان|هایتان|هایشان|ترین)(?=$|[.،؛؟!:])/;

export function tidy(words) {
  const out = [];
  for (const w of words) {
    const text = chars(w.text), prev = out.at(-1);
    if (prev && !w.join && FA.test(text) && (PREFIX.test(prev.text) || (SUFFIX.test(text) && FA.test(prev.text) && !/[.،؛؟!:]$/.test(prev.text))))
      out[out.length - 1] = { ...prev, text: prev.text + ZWNJ + text, end: w.end, src: [...(prev.src || []), ...(w.src || [])] };
    else out.push({ ...w, text });
  }
  return out;
}
