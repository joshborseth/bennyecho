/**
 * Reads a sentence before he says it: how his mouth has to move, where the stress is, where he takes a breath.
 * It only looks at the sound, so it works with any voice, and because it knows the whole sentence in advance he can lift his head just before the word that matters.
 */
export interface Beat { t: number; /** 0 to 1, how much stress it carries. */ power: number; /** Does the voice go up here (1) or down (-1)? */ rise: number }
export interface Track {
  seconds: number;
  /** One value every `step` seconds. */
  step: number;
  open: Float32Array; wide: Float32Array; loud: Float32Array;
  /** Melody of the voice, -1 to 1, slow. */
  tune: Float32Array;
  beats: Beat[];
  /** Silences inside the sentence. */
  pauses: { from: number; to: number }[];
  /** The melody at the end: above 0.3 sounds like a question. */
  ending: number;
}
export const STEP = 0.01;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x)), ramp = (a: number, b: number, x: number) => clamp((x - a) / (b - a));

/** Smooths without delay. `s` is in steps. */
function blur(a: Float32Array, s: number) {
  const r = Math.ceil(s * 2.6), k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s))), sum = k.reduce((x, y) => x + y), o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) { let v = 0; for (let j = -r; j <= r; j++) v += a[clamp(i + j, 0, a.length - 1)] * k[j + r]; o[i] = v / sum; }
  return o;
}

/** Sine and cosine for `spectrum`, worked out once: this has to be quick on a small processor. */
const SIZE = 512, COS = Float32Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / SIZE)), SIN = Float32Array.from({ length: SIZE / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / SIZE));
/** Strength of each frequency in `SIZE` samples (a power of two). */
function spectrum(re: Float32Array, im: Float32Array) {
  const n = SIZE;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, each = SIZE / len;
    for (let k = 0; k < half; k++) {
      const c = COS[k * each], s = SIN[k * each];
      for (let i = k; i < n; i += len) { const m = i + half, x = re[m] * c - im[m] * s, y = re[m] * s + im[m] * c; re[m] = re[i] - x; im[m] = im[i] - y; re[i] += x; im[i] += y; }
    }
  }
}

export function read(samples: Float32Array, rate: number): Track {
  const down = Math.max(1, Math.round(rate / 12000)), r = rate / down, m = Math.floor(samples.length / down), x = new Float32Array(m);
  for (let i = 0; i < m; i++) { let s = 0; for (let j = 0; j < down; j++) s += samples[i * down + j]; x[i] = s / down; }
  const seconds = samples.length / rate, n = Math.max(2, Math.ceil(seconds / STEP) + 1), win = Math.round(r * 0.026), window = Float32Array.from({ length: win }, (_, j) => 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (win - 1))), db = new Float32Array(n), f1 = new Float32Array(n), f2 = new Float32Array(n), hiss = new Float32Array(n), pitch = new Float32Array(n), re = new Float32Array(SIZE), im = new Float32Array(SIZE), hz = r / SIZE;
  for (let i = 0; i < n; i++) {
    const mid = Math.round(i * STEP * r); re.fill(0); im.fill(0);
    for (let j = 0; j < win; j++) { const at = mid - (win >> 1) + j; if (at > 0 && at < m) re[j] = (x[at] - 0.6 * x[at - 1]) * window[j]; }
    spectrum(re, im);
    let all = 1e-9, a = 1e-9, aw = 0, b = 1e-9, bw = 0, high = 0;
    for (let k = 2; k < SIZE / 2; k++) {
      const f = k * hz, p = re[k] * re[k] + im[k] * im[k], q = Math.sqrt(p); all += p;
      if (f > 230 && f < 1000) { a += q; aw += q * f; }
      if (f > 850 && f < 2700) { b += p; bw += p * f; }
      if (f > 3300) high += p;
    }
    db[i] = 10 * Math.log10(all); f1[i] = aw / a; f2[i] = bw / b; hiss[i] = high / all;
  }
  // Loudness against the loud parts of this very sentence.
  const top = Float32Array.from(db).sort()[Math.floor(n * 0.94)], loud = Float32Array.from(db, (d) => ramp(top - 30, top, d));
  const around = Float32Array.from(db, (_, i) => { let v = -99; for (let j = Math.max(0, i - 14); j <= Math.min(n - 1, i + 14); j++) v = Math.max(v, db[j]); return v; });
  const raw = new Float32Array(n), side = new Float32Array(n), sure = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Connected speech never gets quite silent, so small dips count as a mouth that closes.
    const dip = clamp(1 + (db[i] - around[i] + 1.5) / 13, 0.08, 1), vowel = 1 - ramp(0.25, 0.6, hiss[i]);
    raw[i] = loud[i] ** 1.5 * dip * (0.34 + 0.66 * ramp(370, 640, f1[i])) * (0.22 + 0.78 * vowel);
    sure[i] = loud[i] * vowel + 0.02; side[i] = (ramp(1120, 1900, f2[i]) * 2 - 1) * sure[i];
  }
  const open = blur(raw, 1.9), s1 = blur(side, 4), s2 = blur(sure, 4), wide = Float32Array.from(s1, (v, i) => v / s2[i]);

  // Melody: how often the voice repeats itself.
  const thin = Math.max(1, Math.round(r / 6000)), pr = r / thin, y = new Float32Array(Math.floor(m / thin)), span = Math.round(pr * 0.034);
  for (let i = 0; i < y.length; i++) { let s = 0; for (let j = 0; j < thin; j++) s += x[i * thin + j]; y[i] = s / thin; }
  // It changes slowly, so every second step is enough.
  for (let i = 0; i < n; i++) {
    if (loud[i] < 0.35) continue;
    if (i % 2 && pitch[i - 1]) { pitch[i] = pitch[i - 1]; continue; }
    const from = Math.round(i * STEP * pr) - (span >> 1); let best = 0.45, lag = 0;
    for (let l = Math.floor(pr / 330); l <= pr / 65; l++) { let c = 0, e = 1e-9, g = 1e-9; for (let j = 0; j < span; j += 2) { const u = y[from + j] || 0, v = y[from + j + l] || 0; c += u * v; e += u * u; g += v * v; } const q = c / Math.sqrt(e * g) - l * 0.0004; if (q > best) { best = q; lag = l; } }
    if (lag) pitch[i] = 12 * Math.log2(pr / lag);
  }
  const known = [...pitch].filter((p) => p > 0).sort((a, b) => a - b), middle = known[known.length >> 1] ?? 0, on = Float32Array.from(pitch, (p) => (p > 0 && Math.abs(p - middle) < 11 ? 1 : 0)), t1 = blur(Float32Array.from(pitch, (p, i) => (p - middle) * on[i]), 9), t2 = blur(on, 9), tune = Float32Array.from(t1, (v, i) => clamp(v / (t2[i] + 0.08) / 5, -1, 1));

  // Stress: a syllable that is louder, longer or higher than its neighbours.
  const hill = blur(loud, 4.5), slow = blur(loud, 22), beats: Beat[] = [];
  for (let i = 3; i < n - 3; i++) if (hill[i] > hill[i - 1] && hill[i] >= hill[i + 1] && hill[i] > 0.42) {
    const power = clamp((hill[i] - slow[i]) * 1.5 + Math.max(0, tune[i]) * 0.55 + (hill[i] - 0.5) * 0.5), beat = { t: i * STEP, power, rise: clamp((tune[Math.min(n - 1, i + 8)] - tune[Math.max(0, i - 8)]) * 2, -1, 1) }, last = beats.at(-1);
    if (last && beat.t - last.t < 0.3) { if (beat.power > last.power) beats[beats.length - 1] = beat; } else beats.push(beat);
  }
  const pauses: Track["pauses"] = []; let start = -1, end = n - 1;
  while (end > 0 && loud[end] < 0.12) end--;
  for (let i = 0; i <= end; i++) { if (loud[i] < 0.12) { if (start < 0) start = i; } else { if (start > 0 && i - start >= 11) pauses.push({ from: start * STEP, to: i * STEP }); start = -1; } }
  let ending = 0, c = 0; for (let i = Math.max(0, end - 24); i <= end; i++) if (on[i]) { ending += (pitch[i] - middle) / 5; c++; }
  return { seconds, step: STEP, open, wide, loud: hill, tune, beats, pauses, ending: c ? clamp(ending / c, -1, 1) : 0 };
}
/** The value at a moment, between two steps. */
export const at = (a: Float32Array, t: number) => { const u = t / STEP, i = Math.floor(u); return i < 0 || i >= a.length - 1 ? 0 : a[i] + (a[i + 1] - a[i]) * (u - i); };

/** There is no sound for these words: his mouth goes along with the syllables anyway. */
export function imagine(text: string, seconds = 0.5 + text.length * 0.055): Track {
  const n = Math.ceil(seconds / STEP) + 1, open = new Float32Array(n), wide = new Float32Array(n), loud = new Float32Array(n), tune = new Float32Array(n), beats: Beat[] = [], pauses: Track["pauses"] = [], parts = text.toLowerCase().match(/[aeiouy]+|[,.!?;:]/g) ?? ["a"], each = (seconds - 0.3) / parts.length;
  parts.forEach((p, i) => {
    const t = 0.12 + (i + 0.5) * each;
    if (/[^a-z]/.test(p)) { if (i < parts.length - 1) pauses.push({ from: t - each / 2, to: t + each / 2 }); return; }
    const high = /[ae]/.test(p) ? 0.75 : /[o]/.test(p) ? 0.6 : 0.4, side = /[ou]/.test(p) ? -0.7 : /[ei]/.test(p) ? 0.6 : 0.1, power = i % 3 === 0 ? 0.75 : 0.35;
    beats.push({ t, power, rise: 0 });
    for (let k = Math.max(0, Math.floor((t - each) / STEP)); k < Math.min(n, (t + each) / STEP); k++) { const g = Math.cos(clamp(Math.abs(k * STEP - t) / (each * 0.8)) * Math.PI / 2) ** 2; open[k] = Math.max(open[k], high * g); loud[k] = Math.max(loud[k], g * 0.7); wide[k] += (side - wide[k]) * g; tune[k] = Math.max(tune[k], (power - 0.4) * g); }
  });
  return { seconds, step: STEP, open, wide, loud, tune, beats, pauses, ending: /\?\s*$/.test(text) ? 0.6 : -0.2 };
}
