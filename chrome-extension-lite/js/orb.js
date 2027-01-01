// The sphere artwork, moved in 3D by a shader.
// idle: at rest | listening: follows the microphone | working / loading: a steady motion of its own
const VS = "attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x + 1.0, 1.0 - p.y) * 0.5; gl_Position = vec4(p, 0.0, 1.0); }";
const FS = `precision highp float;
varying vec2 v; uniform sampler2D art; uniform float time, amp, voice, tone, spin, ring;
const float R = 0.344; const vec2 C = vec2(0.5, 0.498);
void main(){
  vec2 d = v - C; float r = length(d), a = atan(d.y, d.x);
  float rim = smoothstep(0.35, 1.0, r / R) * (1.0 - smoothstep(1.12, 1.4, r / R));
  float wave = sin(a * 5.0 + time * 2.1) * 0.5 + sin(a * 9.0 - time * 3.3) * 0.3
             + sin(a * (13.0 + floor(tone * 8.0)) + time * 5.0) * voice * 0.8;
  float rr = r / (1.0 + voice * 0.09) - wave * amp * rim;
  // inside the ball the surface turns like a globe
  float q = min(r / R, 1.0), z = sqrt(1.0 - q * q);
  vec2 flow = vec2(sin(d.y * 24.0 + time * 1.7 + z * 5.0), cos(d.x * 22.0 - time * 1.4 + z * 4.0)) * z * (amp * 0.55 + spin);
  vec2 uv = C + (r > 0.0001 ? d / r : vec2(0.0)) * rr + flow;
  vec3 c = texture2D(art, uv).rgb;
  c *= 1.0 + voice * 0.7 * rim + 0.12 * spin * 60.0 * pow(max(0.0, sin(a - time * 2.0)), 6.0) * rim;
  float fade = 1.0 - smoothstep(0.41, 0.5, length(v - 0.5));
  c *= fade;
  if (ring >= 0.0) {
    float band = 1.0 - smoothstep(0.004, 0.007, abs(r - 0.09));
    float on = step(fract((a + 1.5708) / 6.28318), ring);
    c = mix(c, mix(vec3(0.3), vec3(0.16, 0.59, 1.0), on), band);
  }
  gl_FragColor = vec4(c, 1.0);
}`;

export function createOrb(canvas) {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false });
  const g = gl ? null : canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const img = new Image();
  let mode = "idle", level = 0, voice = 0, tone = 0, amp = 0, spin = 0, progress = null, time = 0, last = 0, frame = 0, u = null;

  function setup() {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return console.warn("orb:", gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    u = {};
    for (const name of ["time", "amp", "voice", "tone", "spin", "ring"]) u[name] = gl.getUniformLocation(program, name);
  }

  const kick = () => { if (!frame) frame = requestAnimationFrame(draw); };

  function draw(now) {
    frame = 0;
    if (!img.complete || !img.naturalWidth) return;
    const px = Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2));
    if (px && canvas.width !== px) canvas.width = canvas.height = px;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016), ease = Math.min(1, dt * 10);
    last = now;
    voice += ((mode === "listening" ? level : 0) - voice) * ease;
    level *= Math.exp(-dt * 6);
    const still = calm.matches;
    const wantAmp = still ? 0 : mode === "listening" ? 0.004 + voice * 0.045 : mode === "idle" ? 0 : 0.01;
    const wantSpin = still || mode === "idle" || mode === "listening" ? 0 : 0.006;
    amp += (wantAmp - amp) * ease;
    spin += (wantSpin - spin) * ease;
    time += dt * (mode === "listening" ? 1 + voice * 2 : 1);
    if (gl) {
      if (!u) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(u.time, time); gl.uniform1f(u.amp, amp); gl.uniform1f(u.voice, still ? voice * 0.3 : voice);
      gl.uniform1f(u.tone, tone); gl.uniform1f(u.spin, spin);
      gl.uniform1f(u.ring, progress === null ? -1 : Math.max(0.01, progress));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      const s = canvas.width * (1 + voice * 0.08);
      g.fillStyle = "#000"; g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, (canvas.width - s) / 2, (canvas.height - s) / 2, s, s);
    }
    if (mode !== "idle" || amp > 0.0002 || voice > 0.002 || spin > 0.0002) kick();
  }

  img.onload = () => { if (gl) setup(); kick(); };
  img.src = "img/sphere.webp";
  canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); u = null; });
  canvas.addEventListener("webglcontextrestored", () => { setup(); kick(); });
  new ResizeObserver(kick).observe(canvas);
  return {
    set(next, p = null) { mode = next; progress = p; kick(); },
    feed(samples) {
      let e = 0, crossings = 0;
      for (let i = 0; i < samples.length; i++) {
        e += samples[i] * samples[i];
        if (i && (samples[i] < 0) !== (samples[i - 1] < 0)) crossings++;
      }
      level = Math.min(1, Math.max(level, Math.sqrt(e / samples.length) * 7));
      tone = Math.min(1, crossings / samples.length * 5);
    },
  };
}
