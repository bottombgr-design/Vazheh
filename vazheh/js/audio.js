// Microphone capture and WAV export (files are read in media.js).
export async function openMic(onChunk) {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("insecure context", "NotSupportedError");
  // raw audio first: the model was trained without echo cancellation / noise suppression
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const ctx = new AudioContext();
  try {
    if (location.protocol === "chrome-extension:") await ctx.audioWorklet.addModule("js/worklet.js");  // blob: scripts are not allowed there
    else {
      // fetched first and loaded from memory: the Android WebView reliably serves fetch() from the APK
      const source = await (await fetch("js/worklet.js")).blob();
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    }
    const node = new AudioWorkletNode(ctx, "capture");
    node.port.onmessage = e => onChunk(e.data);
    ctx.createMediaStreamSource(stream).connect(node);
    if (ctx.state === "suspended") await ctx.resume();
  } catch (err) {
    stream.getTracks().forEach(t => t.stop()); ctx.close();
    throw err;
  }
  return { close() { stream.getTracks().forEach(t => t.stop()); ctx.close(); } };
}


export function join(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export function wav(pcm) {
  const n = pcm.length, b = new DataView(new ArrayBuffer(44 + 2 * n));
  const text = (o, t) => [...t].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
  text(0, "RIFF"); b.setUint32(4, 36 + 2 * n, true); text(8, "WAVEfmt ");
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 16000, true); b.setUint32(28, 32000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  text(36, "data"); b.setUint32(40, 2 * n, true);
  for (let i = 0; i < n; i++) b.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return new Blob([b], { type: "audio/wav" });
}
