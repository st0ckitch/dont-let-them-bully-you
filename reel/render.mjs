// Renders reel.html to a vertical 1080x1920 MP4 (H.264 + AAC), ready for
// Instagram Reels / TikTok / YouTube Shorts.
//
//   node reel/render.mjs                 full render -> reel/out/light-sparring.mp4
//   node reel/render.mjs --stills 1,5,16.4   PNG stills at those seconds (fast iteration)
//   node reel/render.mjs --sheet ilia:hook   contact sheet of one clip on one fighter
//
// Needs: `npm install` (vite), playwright + chromium, ffmpeg.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { synthSoundtrack } from './audio.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = createRequire('/opt/node-tools/')('playwright')); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'reel', 'out');
mkdirSync(OUT, { recursive: true });
const arg = k => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };

const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 5199, strictPort: false } });
await server.listen();
const url = `${server.resolvedUrls.local[0]}reel.html`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
page.on('pageerror', e => console.error('PAGE ERROR', e.message));
page.on('console', m => { if (m.type() === 'error') console.error('console:', m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.__reel, null, { timeout: 180000 });
const info = await page.evaluate(() => ({ fps: __reel.fps, frames: __reel.frames, sfx: __reel.sfx, T: __reel.T, clips: __reel.clips }));
const stage = page.locator('#stage');

try {
  if (arg('--sheet')) {
    const [who, clip] = arg('--sheet').split(':');
    const dur = info.clips[clip];
    if (!dur) throw new Error(`unknown clip ${clip}; have ${Object.keys(info.clips).join(' ')}`);
    const n = 12, files = [];
    for (let i = 0; i < n; i++) {
      const ct = (dur * i) / n;
      await page.evaluate(([w, c, t]) => __reel.pose(w, c, t, 1.2), [who, clip, ct]);
      const f = path.join(OUT, `sheet_${i}.png`);
      await stage.screenshot({ path: f });
      files.push(f);
    }
    const out = path.join(OUT, `sheet_${who}_${clip}.jpg`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(OUT, 'sheet_%d.png'),
      '-vf', 'crop=760:1100:160:560,scale=253:-1,tile=6x2', '-frames:v', '1', out]);
    console.log(`${out}  (${clip} = ${dur.toFixed(2)}s, ${n} frames, step ${(dur / n).toFixed(3)}s)`);
  } else if (arg('--stills')) {
    for (const s of arg('--stills').split(',').map(Number)) {
      await page.evaluate(n => __reel.frame(n), Math.round(s * info.fps));
      const f = path.join(OUT, `still_${s.toFixed(2)}.jpg`);
      await stage.screenshot({ path: f, type: 'jpeg', quality: 85 });
      console.log(f);
    }
  } else {
    const wav = path.join(OUT, 'soundtrack.wav');
    writeFileSync(wav, synthSoundtrack(info, ROOT));
    const mp4 = path.join(OUT, 'light-sparring.mp4');
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(info.fps), '-c:v', 'mjpeg', '-i', '-',
      '-i', wav,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-shortest', mp4],
      { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((res, rej) => ff.on('close', c => (c === 0 ? res() : rej(new Error(`ffmpeg exit ${c}`)))));
    const t0 = Date.now();
    for (let n = 0; n < info.frames; n++) {
      await page.evaluate(k => __reel.frame(k), n);
      const buf = await stage.screenshot({ type: 'jpeg', quality: 96 });
      if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
      if (n % 60 === 0) console.log(`frame ${n}/${info.frames}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    ff.stdin.end();
    await done;
    console.log(mp4);
  }
} finally {
  await browser.close();
  await server.close();
}
