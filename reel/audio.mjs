// Soundtrack for the reel, synthesized from scratch so there is nothing to
// license: a drum/bass loop under the barrages, whooshes on every strike, the
// knockout hit, a ring bell, plus the two fighters' own win lines from
// public/assets. Returns a 48 kHz stereo 16-bit WAV as a Buffer.
//
// Event times come from the page's own timeline (`__reel.sfx`), so picture and
// sound cannot drift apart when the edit changes.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const SR = 48000;

export function synthSoundtrack(info, root) {
  const { T, sfx } = info;
  const N = Math.ceil((info.frames / info.fps) * SR);
  const L = new Float32Array(N), R = new Float32Array(N);

  let seed = 1234567;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };

  /** mix mono generator g(i, tSec) for `dur` seconds at time t0, with pan -1..1 */
  const put = (t0, dur, gain, pan, g) => {
    const s0 = Math.round(t0 * SR), n = Math.round(dur * SR);
    const gl = gain * Math.sqrt((1 - pan) / 2), gr = gain * Math.sqrt((1 + pan) / 2);
    for (let i = 0; i < n; i++) {
      const k = s0 + i;
      if (k < 0 || k >= N) continue;
      const v = g(i, i / SR);
      L[k] += v * gl; R[k] += v * gr;
    }
  };

  // band-passed noise with a moving centre frequency (state-variable filter)
  const sweptNoise = (dur, f0, f1, q) => {
    let lo = 0, bp = 0;
    return (_i, t) => {
      const u = t / dur, fc = f0 * (f1 / f0) ** u;
      const f = 2 * Math.sin(Math.PI * fc / SR);
      const hi = rnd() - lo - q * bp;
      bp += f * hi; lo += f * bp;
      return bp * Math.sin(Math.PI * u) ** 1.5;
    };
  };
  const tone = (f0, f1, dur, decay) => {
    let ph = 0;
    return (_i, t) => {
      ph += (2 * Math.PI * (f0 * (f1 / f0) ** (t / dur))) / SR;
      return Math.sin(ph) * Math.exp(-t / decay);
    };
  };

  const kick = (t, g = 1) => put(t, 0.3, 0.9 * g, 0, tone(160, 42, 0.3, 0.11));
  const snare = (t, g = 1) => {
    let lp = 0;
    put(t, 0.16, 0.42 * g, 0, (_i, tt) => { const n = rnd(); lp += 0.35 * (n - lp); return (n - lp) * Math.exp(-tt / 0.045); });
    put(t, 0.1, 0.3 * g, 0, tone(210, 150, 0.1, 0.03));
  };
  const hat = (t, g = 1, pan = 0.25) => {
    let prev = 0;
    put(t, 0.05, 0.17 * g, pan, (_i, tt) => { const n = rnd(); const hp = n - prev; prev = n; return hp * Math.exp(-tt / 0.012); });
  };
  const bass = (t, hz, dur, g = 1) => {
    let ph = 0, lp = 0;
    put(t, dur, 0.34 * g, 0, (_i, tt) => {
      ph += hz / SR;
      const saw = 2 * (ph % 1) - 1;
      lp += 0.06 * (saw - lp);
      return lp * Math.min(1, tt / 0.005) * Math.exp(-tt / (dur * 0.7));
    });
  };

  // one drum/bass section. `double` = frantic double-time hats, pitched up.
  const section = (a, b, bpm, double, g = 1) => {
    const beat = 60 / bpm, roots = [55, 55, 65.41, 49];
    for (let n = 0, t = a; t < b - 0.02; n++, t = a + n * beat / 2) {
      const step = n % 8, bar = Math.floor(n / 8);
      const hz = roots[bar % 4] * (double ? 1.335 : 1);
      if (step === 0 || step === 3 || step === 5) kick(t, g);
      if (step === 2 || step === 6) snare(t, g);
      hat(t, g, step % 2 ? 0.4 : -0.2);
      if (double) hat(t + beat / 4, g * 0.7, 0.1);
      if (step !== 2 && step !== 6) bass(t, step === 7 ? hz * 2 : hz, beat / 2, g);
    }
  };
  // intro: just a nervous closed hat, like a clock
  for (let t = 0.0; t < T.card1 - 0.1; t += 0.4) hat(t, 0.8, 0);
  section(T.rush, T.card2, 150, false);
  section(T.air, T.snap, 172, true);
  section(T.chase, T.endCard, 172, true, 0.9);
  section(T.endCard, info.frames / info.fps - 0.3, 150, false, 0.55);

  const decode = rel => {
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path.join(root, 'public', rel),
      '-f', 'f32le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 1 << 28 });
    return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength >> 2);
  };
  const voice = (t, rel, gain) => { const v = decode(rel); put(t, v.length / SR, gain, 0, i => v[i]); };

  let side = 1;
  for (const e of sfx) {
    side = -side;
    switch (e.type) {
      case 'whoosh': put(e.t, 0.2, 0.5, side * 0.45, sweptNoise(0.2, 500 + 400 * Math.abs(rnd()), 3200, 0.7)); break;
      case 'whooshBig': put(e.t, 0.5, 0.75, 0, sweptNoise(0.5, 250, 4200, 0.5)); break;
      case 'pop': put(e.t, 0.07, 0.3, 0, tone(1100, 650, 0.07, 0.03)); break;
      case 'card':
        put(e.t, 0.7, 0.95, 0, tone(95, 38, 0.7, 0.28));
        put(e.t, 0.12, 0.3, 0, sweptNoise(0.12, 4000, 900, 0.9));
        break;
      case 'stop': {              // tape-stop: the beat winds down as patience hits zero
        let ph = 0;
        put(e.t, 0.55, 0.4, 0, (_i, t) => { const u = t / 0.55; ph += (220 * (1 - u) ** 2 + 20) / SR; return (2 * (ph % 1) - 1) * (1 - u) * 0.8; });
        break;
      }
      case 'impact': {
        const sub = tone(120, 28, 1.1, 0.42);
        let lp = 0;
        put(e.t, 1.1, 1.5, 0, (i, t) => {
          lp += 0.18 * (rnd() - lp);
          return Math.tanh(2.4 * (sub(i, t) + lp * 2.2 * Math.exp(-t / 0.09)));
        });
        put(e.t, 0.06, 0.6, 0, sweptNoise(0.06, 6000, 1500, 1));
        break;
      }
      case 'bodyfall': put(e.t, 0.3, 0.8, -0.2, tone(85, 45, 0.3, 0.09)); break;
      case 'bell':
        for (let k = 0; k < 3; k++) {
          const t0 = e.t + k * 0.24;
          for (const [mul, amp, dec] of [[1, 1, 0.9], [2.76, 0.5, 0.55], [5.4, 0.28, 0.3], [8.93, 0.14, 0.18]]) {
            put(t0, 2.2, 0.16 * amp, 0, tone(784 * mul, 784 * mul, 2.2, dec));
          }
        }
        break;
      case 'rise': {              // slide whistle up as Merab un-falls
        let ph = 0;
        put(e.t, 1.1, 0.3, -0.3, (_i, t) => {
          const u = t / 1.1;
          ph += (2 * Math.PI * (280 + 1100 * u * u) * (1 + 0.012 * Math.sin(t * 38))) / SR;
          return Math.sin(ph) * Math.sin(Math.PI * Math.min(1, u * 1.02)) ** 0.5;
        });
        break;
      }
      case 'voice_ilia': voice(e.t, 'assets/fighters/ilia/win.m4a', 1.0); break;
      case 'voice_merab': voice(e.t, 'assets/fighters/merab/win.m4a', 1.0); break;
    }
  }

  // soft-clip master and write WAV
  const pcm = Buffer.alloc(44 + N * 4);
  pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + N * 4, 4); pcm.write('WAVEfmt ', 8);
  pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36); pcm.writeUInt32LE(N * 4, 40);
  const fadeN = 0.25 * SR;
  for (let i = 0; i < N; i++) {
    const f = Math.min(1, (N - i) / fadeN);
    pcm.writeInt16LE(Math.round(Math.tanh(L[i] * 0.8) * f * 32000), 44 + i * 4);
    pcm.writeInt16LE(Math.round(Math.tanh(R[i] * 0.8) * f * 32000), 46 + i * 4);
  }
  return pcm;
}
