// Reads an audio or video file as 16 kHz mono parts of about 180 s, much faster than playing it.
// Container and codec work: mediabunny (MPL-2.0) on top of the browser's WebCodecs.
export const PART_SECONDS = 180;
const RATE = 16000, SEARCH = 5 * RATE;
const FALLBACK_LIMIT = 300e6;  // decoding a whole file at once needs a lot of memory

// streaming windowed-sinc resampler (any rate -> 16 kHz)
export function resampler(from) {
  if (from === RATE) return { push: x => x, end: () => new Float32Array(0) };
  const step = from / RATE, cut = Math.min(1, RATE / from) * 0.94, half = Math.ceil(12 / cut), PHASES = 256;
  const table = [];
  for (let p = 0; p <= PHASES; p++) {
    const row = new Float32Array(2 * half);
    let sum = 0;
    for (let k = 0; k < 2 * half; k++) {
      const d = k - half + 1 - p / PHASES, a = Math.PI * d * cut;
      const w = 0.42 + 0.5 * Math.cos(Math.PI * d / half) + 0.08 * Math.cos(2 * Math.PI * d / half);
      sum += row[k] = (a ? Math.sin(a) / a : 1) * (Math.abs(d) < half ? w : 0);
    }
    for (let k = 0; k < 2 * half; k++) row[k] /= sum;
    table.push(row);
  }
  let buf = new Float32Array(half), pos = half;  // leading zeros: output starts at input time 0
  function push(x) {
    const next = new Float32Array(buf.length + x.length);
    next.set(buf); next.set(x, buf.length); buf = next;
    const out = new Float32Array(Math.max(0, Math.ceil((buf.length - half - pos) / step) + 1));
    let n = 0;
    for (; Math.floor(pos) + half < buf.length; pos += step) {
      const i = Math.floor(pos), row = table[Math.round((pos - i) * PHASES)];
      let s = 0;
      for (let k = 0, j = i - half + 1; k < row.length; k++, j++) s += row[k] * buf[j];
      out[n++] = s;
    }
    const drop = Math.max(0, Math.floor(pos) - half);
    buf = buf.slice(drop); pos -= drop;
    return out.subarray(0, n);
  }
  return { push, end: () => push(new Float32Array(half)) };
}

// the quietest 0.2 s in [from, to): cutting there avoids splitting a word
export function quietest(pcm, from, to) {
  const win = RATE / 5, hop = RATE / 50;
  let best = to, low = Infinity;
  for (let o = from; o + win <= to; o += hop) {
    let e = 0;
    for (let i = o; i < o + win; i++) e += pcm[i] * pcm[i];
    if (e <= low) { low = e; best = o + win / 2; }
  }
  return best;
}

// 16 kHz blocks of any size -> parts that end at a pause near every 30 s mark
async function* cutParts(blocks, seconds) {
  const PART = seconds * RATE;
  let buf = new Float32Array(PART * 2), length = 0, start = 0, index = 0;
  for await (const block of blocks) {
    if (length + block.length > buf.length) {
      const bigger = new Float32Array((length + block.length) * 2);
      bigger.set(buf.subarray(0, length)); buf = bigger;
    }
    buf.set(block, length); length += block.length;
    for (;;) {
      const mark = (index + 1) * PART - start;
      if (length <= mark) break;
      const end = quietest(buf, mark - SEARCH, mark);
      yield { index, start, pcm: buf.slice(0, end) };
      buf.copyWithin(0, end, length); length -= end; start += end; index++;
    }
  }
  if (length) yield { index, start, pcm: buf.slice(0, length) };
}

async function* decodeTrack(track, AudioSampleSink) {
  let rs, rate, position = 0;  // position: input frames fed so far
  for await (const sample of new AudioSampleSink(track).samples()) {
    try {
      const frames = sample.numberOfFrames, channels = sample.numberOfChannels;
      if (!rs) { rate = sample.sampleRate; rs = resampler(rate); }
      const mono = new Float32Array(frames), plane = new Float32Array(frames);
      for (let c = 0; c < channels; c++) {
        sample.copyTo(plane, { planeIndex: c, format: "f32-planar" });
        for (let i = 0; i < frames; i++) mono[i] += plane[i] / channels;
      }
      // keep the timeline: silence where the recording has a gap
      const gap = Math.round(sample.timestamp * rate) - position;
      if (gap > rate / 10) { yield rs.push(new Float32Array(Math.min(gap, rate * 600))); position += gap; }
      position += frames;
      yield rs.push(mono);
    } finally { sample.close(); }
  }
  if (rs) yield rs.end();
}

async function wholeFile(file) {
  if (file.size > FALLBACK_LIMIT) throw new Error("errFormat");
  const ctx = new OfflineAudioContext(1, 1, RATE);  // decodeAudioData resamples to the context's rate
  const audio = await ctx.decodeAudioData(await file.arrayBuffer());
  const pcm = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const d = audio.getChannelData(c);
    for (let i = 0; i < d.length; i++) pcm[i] += d[i] / audio.numberOfChannels;
  }
  return { duration: audio.duration, parts: (seconds = PART_SECONDS) => cutParts([pcm], seconds), close() {} };
}

// -> { duration (s), parts(): async iterator of {index, start (samples), pcm}, close() }
export async function openMedia(file) {
  let input;
  try {
    const { Input, BlobSource, ALL_FORMATS, AudioSampleSink } = await import("./vendor/mediabunny.min.mjs");
    input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) throw new Error("errNoAudio");
    const duration = await track.computeDuration();
    return { duration, parts: (seconds = PART_SECONDS) => cutParts(decodeTrack(track, AudioSampleSink), seconds), close: () => input.dispose() };
  } catch (err) {
    input?.dispose();
    console.warn("streamed decoding unavailable:", err);
    try { return await wholeFile(file); }
    catch (e) { throw e.name === "EncodingError" ? new Error("No readable audio in this file.") : e; }
  }
}

// cuts a part into up to n pieces at pauses, one per engine; short parts are not worth cutting
export function split(pcm, n) {
  n = Math.max(1, Math.min(n, Math.floor(pcm.length / (20 * RATE))));
  const cuts = [0];
  for (let i = 1; i < n; i++) {
    const mark = Math.round(pcm.length * i / n);
    cuts.push(quietest(pcm, mark - SEARCH, mark));
  }
  cuts.push(pcm.length);
  return cuts.slice(1).map((end, i) => ({ offset: cuts[i] / RATE, pcm: pcm.slice(cuts[i], end) }));
}
