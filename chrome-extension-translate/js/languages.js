// One list of languages: everything tinytranslate can translate, marked with the speech code Vazheh can hear.
import { PACKS } from "./catalog.js";
import { SIZES } from "./tt-sizes.js";

// script variants: [speech code, translation code, tinytranslate variant id]
const VARIANTS = [
  ["zh-Hans", "zh", 0], ["zh-Hant", "zh", 1], ["uz-Latn", "uz", 0], ["uz-Cyrl", "uz", 1],
  ["ku-Kurmanji", "ku", 0], ["ku-Sorani", "ku", 0], ["no-Bokmål", "no", 0], ["no-Nynorsk", "no", 0],
];
const NAMES = {
  "zh-Hans": "Chinese (Simplified)", "zh-Hant": "Chinese (Traditional)", "uz-Latn": "Uzbek (Latin)", "uz-Cyrl": "Uzbek (Cyrillic)",
  "ku-Kurmanji": "Kurdish (Kurmanji)", "ku-Sorani": "Kurdish (Sorani)", "no-Bokmål": "Norwegian (Bokmål)", "no-Nynorsk": "Norwegian (Nynorsk)",
};
const heard = new Set(PACKS.flatMap(p => p.langs));

function entry(id, tt, variant) {
  const display = l => { try { return new Intl.DisplayNames([l], { type: "language" }).of(tt); } catch { return tt; } };
  const name = NAMES[id] || display("en");
  const native = NAMES[id] ? name : display(tt);
  const speech = heard.has(id) ? id : null;
  return { id, tt, variant, speech, name, label: native && native !== name ? `${name} · ${native}` : name };
}

const special = new Set(VARIANTS.map(v => v[1]));
export const LANGUAGES = [
  ...VARIANTS.map(([id, tt, v]) => entry(id, tt, v)),
  ...Object.keys(SIZES).filter(c => !special.has(c)).map(c => entry(c, c, 0)),
].sort((a, b) => a.name.localeCompare(b.name));
export const language = id => LANGUAGES.find(l => l.id === id);

// English and Farsi live in the base pack; another pack already needed for the other side may cover both.
export function speechPack(id, other) {
  const has = (p, c) => p.langs.includes(c);
  const base = PACKS[0];
  if (other && !has(base, other)) {
    const shared = PACKS.find(p => !p.base && has(p, other) && has(p, id));
    if (shared) return shared;
  }
  if (has(base, id)) return base;
  return PACKS.find(p => !p.base && p.langs.includes(id)) || null;
}
