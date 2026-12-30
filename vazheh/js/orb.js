// The picture, alive. Two layers of the artwork turn against each other and the waveform follows the voice.
// modes: idle (the picture at rest) | loading | listening | working
const SIZE = 880, BARS = 36;

export function createOrb(canvas) {
  const g = canvas.getContext("2d");
  const load = src => { const i = new Image(); i.src = src; i.onload = () => kick(); return i; };
  const still = load("img/orb.webp"), ring = load("img/ring.webp"), core = load("img/core.webp");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const levels = new Array(BARS).fill(0);
  let mode = "idle", live = 0, level = 0, smooth = 0, progress = null, angle = 0, inner = 0, last = 0, frame = 0, sinceBar = 0;

  function kick() { if (!frame) frame = requestAnimationFrame(draw); }

  function fit() {
    const px = Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2));
    if (px && canvas.width !== px) canvas.width = canvas.height = px;
  }

  function layer(img, size, turn, scale, alpha) {
    if (!img.complete || !img.naturalWidth || alpha <= 0) return;
    g.save();
    g.globalAlpha = alpha;
    g.translate(SIZE / 2, SIZE / 2);
    g.rotate(turn);
    g.scale(scale, scale);
    g.drawImage(img, -size / 2, -size / 2, size, size);
    g.restore();
  }

  function waveform(t, alpha) {
    const c = SIZE / 2;
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < BARS; i++) {
        // i = 0 next to the centre ring; newest sound starts there and travels outwards
        const x = c + side * (92 + i * 9.4);
        let a = mode === "listening" ? levels[i] : mode === "working" ? 0.55 * Math.max(0, Math.sin(t * 6 - i * 0.45)) ** 3 : 0.04;
        const h = 4 + a * 150 * (1 - 0.55 * i / BARS) * (0.65 + 0.35 * Math.abs(Math.sin(i * 2.3)));
        g.globalAlpha = alpha * (1 - 0.6 * i / BARS);
        g.fillStyle = side < 0 ? "#b14bd0" : "#3f7fd6";
        g.beginPath();
        g.roundRect(x - 2, c - h / 2, 4, h, 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  function draw(now) {
    frame = 0;
    fit();
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016), t = now / 1000;
    last = now;
    live += ((mode === "idle" ? 0 : 1) - live) * Math.min(1, dt * 6);
    smooth += (level - smooth) * Math.min(1, dt * 12);
    level *= Math.exp(-dt * 6);
    if ((sinceBar += dt) > 0.035) { sinceBar = 0; levels.pop(); levels.unshift(smooth); }

    const speed = calm.matches ? 0 : { idle: 0, loading: 0.25, listening: 0.18 + smooth * 0.9, working: 1.25 }[mode];
    angle += speed * dt;
    inner -= speed * dt * 1.8;
    if (mode === "idle") {  // settle onto the nearest symmetric position, so the fade to the still picture is clean
      const q = Math.PI;
      angle += (Math.round(angle / q) * q - angle) * Math.min(1, dt * 5);
      inner += (Math.round(inner / q) * q - inner) * Math.min(1, dt * 5);
    }
    const breathe = calm.matches ? 1 : 1 + smooth * 0.07 + (mode === "idle" ? 0 : Math.sin(t * 2.2) * 0.008);

    g.setTransform(canvas.width / SIZE, 0, 0, canvas.width / SIZE, 0, 0);
    g.clearRect(0, 0, SIZE, SIZE);
    layer(still, SIZE, 0, 1, 1 - live);
    layer(ring, 740, angle, breathe, live);
    layer(core, 740, inner, 1 + (breathe - 1) * 2, live);
    if (live > 0.01) waveform(t, live);
    if (progress !== null) {
      g.lineCap = "round"; g.lineWidth = 10;
      g.strokeStyle = "rgba(127,127,127,.22)";
      g.beginPath(); g.arc(SIZE / 2, SIZE / 2, 64, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = "#6d4fd0";
      g.beginPath(); g.arc(SIZE / 2, SIZE / 2, 64, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.01, progress)); g.stroke();
    }
    if (mode !== "idle" || live > 0.005) kick();
    else if (live) { live = 0; kick(); }
  }

  new ResizeObserver(kick).observe(canvas);
  return {
    set(next, p = null) { mode = next; progress = p; if (next !== "listening") levels.fill(0); kick(); },
    feed(samples) {
      let e = 0;
      for (const v of samples) e += v * v;
      level = Math.min(1, Math.max(level, Math.sqrt(e / samples.length) * 6));
    },
  };
}
