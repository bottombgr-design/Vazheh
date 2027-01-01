// Speech packs. The base pack (English + Farsi) is all the app needs; everything else is optional.
// Files come from ./models/ when they are next to the app, otherwise from the Vazheh repository,
// pinned to one commit so that models and engine always match.
export const MODEL_SOURCES = [
  "./models/",
  "https://raw.githubusercontent.com/Ronin9388/Vazheh/8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0/models/",
];

export const BASE_PACK = {
  id: "en-fa", model: "en-fa.tzf", base: true, langs: ["en", "fa"],
  files: [
    { name: "en-fa.tzf", mb: 30.1 },
    { name: "silero_vad.onnx", mb: 1.9 },
    { name: "tinypar.tpar", mb: 0.7 },
    { name: "tinylid.bin", mb: 3.9 },
  ],
};

const pack = (id, mb, langs) => ({ id, model: id + ".tzf", langs, files: [{ name: id + ".tzf", mb }] });

export const PACKS = [
  BASE_PACK,
  { ...pack("fa", 35.8, ["fa"]), note: "faPlus" },
  pack("ar", 31.3, ["ar"]),
  pack("tr-az", 31.3, ["tr", "az"]),
  pack("ku", 36.8, ["ku-Kurmanji", "ku-Sorani"]),
  pack("fr-de", 32.3, ["fr", "de"]),
  pack("en-es-it-pt", 32.2, ["es", "it", "pt"]),
  pack("en-ru-uk", 33.4, ["ru", "uk"]),
  pack("hi-mr-ur", 31.8, ["hi", "mr", "ur"]),
  pack("zh", 37.2, ["zh-Hans", "zh-Hant"]),
  pack("yue", 39.7, ["yue"]),
  pack("ja", 38.8, ["ja"]),
  pack("ko", 37.8, ["ko"]),
  pack("he", 37.8, ["he"]),
  pack("tg", 36.7, ["tg"]),
  pack("uz", 34.2, ["uz-Latn", "uz-Cyrl"]),
  pack("tk", 36.8, ["tk"]),
  pack("kk-ky", 37.8, ["kk", "ky"]),
  pack("tt-ba", 37.8, ["tt", "ba"]),
  pack("ka-hy", 36.8, ["ka", "hy"]),
  pack("id-ms", 31.3, ["id", "ms"]),
  pack("vi", 36.8, ["vi"]),
  pack("th-lo", 36.8, ["th", "lo"]),
  pack("en-km", 30.1, ["km"]),
  pack("my", 35.8, ["my"]),
  pack("bn", 35.8, ["bn"]),
  pack("gu-bn-pa-si-or-as", 38.3, ["gu", "bn", "pa", "si", "or", "as"]),
  pack("ta-te-kn-ml", 38.7, ["ta", "te", "kn", "ml"]),
  pack("am", 36.7, ["am"]),
  pack("nl-sv-no-da-is-af", 38.3, ["nl", "sv", "no-Bokmål", "no-Nynorsk", "da", "is", "af"]),
  pack("pl-cs-sk", 31.8, ["pl", "cs", "sk"]),
  pack("bg-sr-hr-bs-sl-mk", 36.8, ["bg", "sr", "hr", "bs", "sl", "mk"]),
  pack("ro-sq", 36.8, ["ro", "sq"]),
  pack("el", 35.8, ["el"]),
  pack("hu-fi-et", 37.8, ["hu", "fi", "et"]),
  pack("lt-lv", 36.8, ["lt", "lv"]),
  pack("be", 36.8, ["be"]),
  pack("mn", 36.7, ["mn"]),
];

export const packSize = p => p.files.reduce((s, f) => s + f.mb, 0);
export const baseCode = code => code.split(/[-_]/)[0];

const NATIVE = {
  en: "English", fa: "فارسی", ar: "العربية", tr: "Türkçe", az: "Azərbaycanca", ku: "Kurdî / کوردی",
  tg: "Тоҷикӣ", ur: "اردو", he: "עברית", "zh-Hans": "简体中文", "zh-Hant": "繁體中文", yue: "粵語",
  "ku-Kurmanji": "Kurmancî", "ku-Sorani": "سۆرانی",
  "uz-Latn": "Oʻzbekcha", "uz-Cyrl": "Ўзбекча", "no-Bokmål": "Norsk bokmål", "no-Nynorsk": "Norsk nynorsk",
};

export function langName(code, locale) {
  const dn = l => {
    try {
      const n = new Intl.DisplayNames([l], { type: "language" }).of(baseCode(code));
      return n.charAt(0).toLocaleUpperCase(l) + n.slice(1);
    } catch { return code; }
  };
  const native = NATIVE[code] || dn(baseCode(code));
  let local = dn(locale);
  if (code.includes("-")) local += ` (${code.split("-")[1]})`;
  return { native, local };
}
