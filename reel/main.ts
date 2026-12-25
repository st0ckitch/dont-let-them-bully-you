// Scripted social-media reel built from the game's own fighter models and
// animation clips. Nothing here is interactive: the whole film is a pure
// function of the frame index, so tools/../reel/render.mjs can step it frame
// by frame in headless Chromium and get the same video every time.
//
//   story: Ilia asks Merab for "light sparring". Merab does not know the word.
import * as THREE from 'three';
import { loadAssets } from '../src/anim.ts';
import { FIGHTERS } from '../src/fighters/index.ts';

const W = 1080, H = 1920, FPS = 30;
const $ = (s: string): HTMLElement => document.querySelector(s) as HTMLElement;

// ---------- story beats (video seconds) ----------
const T = {
  card1: 3.5,      // "0.4 seconds later"
  rush: 4.3,       // barrage 1
  card2: 10.3,     // "45 minutes later"
  air: 11.1,       // barrage 2: Merab punching air at double speed
  snap: 15.0,      // patience hits zero, everything slows
  punch: 15.9,     // Ilia steps in
  cheer: 19.2,     // Ilia celebrates to camera
  rise: 21.4,      // Merab gets back up behind him
  chase: 24.0,     // Ilia runs
  endCard: 25.6,
  end: 27.6,
};

// ---------- renderer / scene (lighting mirrors src/main.ts) ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('#gl') as HTMLCanvasElement, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07070c);
scene.fog = new THREE.Fog(0x07070c, 14, 34);
const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 60);

const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 48), new THREE.MeshStandardMaterial({ color: 0x08080d, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.35;
scene.add(ground);

scene.add(new THREE.HemisphereLight(0xd8e2ff, 0x1c1c26, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 3.0);
key.position.set(2.5, 7, 3.5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = key.shadow.camera.bottom = -6;
key.shadow.camera.right = key.shadow.camera.top = 6;
key.shadow.camera.near = 1;
key.shadow.camera.far = 18;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
scene.add(key);
const blueRim = new THREE.PointLight(0x3b62ff, 35, 18);
blueRim.position.set(-5.5, 3.2, -2);
const redRim = new THREE.PointLight(0xff3348, 35, 18);
redRim.position.set(5.5, 3.2, -2);
const spot = new THREE.SpotLight(0xffffff, 320, 26, 0.7, 0.5);
spot.position.set(0, 9, 0);
const fill = new THREE.DirectionalLight(0xbfcaff, 1.1);
fill.position.set(-3, 4, -4);
const faceFill = new THREE.DirectionalLight(0xfff0dd, 1.0);
scene.add(blueRim, redRim, spot, spot.target, fill, faceFill, faceFill.target);

// ---------- helpers ----------
const clamp01 = (u: number): number => Math.min(1, Math.max(0, u));
const smooth = (u: number): number => { u = clamp01(u); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;
const span = (t: number, a: number, b: number): number => clamp01((t - a) / (b - a));

/** keyframed vector track: rows of [time, ...values], eased between rows */
function track(keys: number[][], t: number): number[] {
  if (t <= keys[0][0]) return keys[0].slice(1);
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const a = keys[i - 1], b = keys[i];
      const u = smooth((t - a[0]) / (b[0] - a[0]));
      return a.slice(1).map((v, k) => lerp(v, b[k + 1], u));
    }
  }
  return keys[keys.length - 1].slice(1);
}

/** playback speed of the fighters' animation at video time t (slow motion) */
let impactT = Infinity;
function speedAt(t: number): number {
  if (t >= T.snap && t < T.punch) return lerp(1, 0.1, smooth(span(t, T.snap, T.snap + 0.25)));
  if (t >= impactT - 0.12 && t < impactT + 0.9) return 0.22;
  if (t >= impactT + 0.9 && t < impactT + 1.3) return lerp(0.22, 1, span(t, impactT + 0.9, impactT + 1.3));
  return 1;
}

// ---------- actors ----------
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _ry = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

class Actor {
  readonly root = new THREE.Group();
  readonly mixer: THREE.AnimationMixer;
  readonly actions: Record<string, THREE.AnimationAction> = {};
  readonly head: THREE.Bone | undefined;
  current: THREE.AnimationAction | null = null;
  /** extra world-space head turn in radians, applied after the clip */
  headYaw = 0;

  constructor(model: { scene: THREE.Group; bones: Record<string, THREE.Bone> }, clips: Record<string, THREE.AnimationClip>) {
    this.root.add(model.scene);
    scene.add(this.root);
    this.mixer = new THREE.AnimationMixer(model.scene);
    for (const [k, c] of Object.entries(clips)) this.actions[k] = this.mixer.clipAction(c);
    this.head = model.bones['Head'];
  }

  dur(key: string): number { return this.actions[key].getClip().duration; }

  play(key: string, o: { once?: boolean; fade?: number; ts?: number; at?: number } = {}): void {
    const next = this.actions[key];
    if (!next) throw new Error(`no clip ${key}`);
    const ts = o.ts ?? 1, fade = o.fade ?? 0.18;
    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(ts);
    next.setEffectiveWeight(1);
    next.setLoop(o.once ? THREE.LoopOnce : THREE.LoopRepeat, o.once ? 1 : Infinity);
    next.clampWhenFinished = !!o.once;
    if (o.at !== undefined) next.time = o.at;
    else if (ts < 0) next.time = next.getClip().duration;
    if (this.current && this.current !== next) this.current.crossFadeTo(next, fade, false);
    else next.fadeIn(fade);
    next.play();
    this.current = next;
  }

  update(dt: number): void {
    this.mixer.update(dt);
    if (this.head && this.headYaw) {
      // rotate about world-up regardless of how the rig orients the bone
      this.head.parent!.getWorldQuaternion(_pq);
      _ry.setFromAxisAngle(UP, this.headYaw);
      _q.copy(_pq).invert().multiply(_ry).multiply(_pq).multiply(this.head.quaternion);
      this.head.quaternion.copy(_q);
    }
  }

  reset(): void {
    this.mixer.stopAllAction();
    this.current = null;
    this.headYaw = 0;
  }
}

let merab: Actor, ilia: Actor;

// ---------- timeline ----------
interface Cue { t: number; run: () => void; }
interface Sfx { t: number; type: string; }
let cues: Cue[] = [];
const sfx: Sfx[] = [];
const at = (t: number, run: () => void): void => { cues.push({ t, run }); };

const YAW_R = Math.PI / 2;    // facing +X
const YAW_L = -Math.PI / 2;   // facing -X

// position tracks: [t, x, z, yaw]
let merabTrack: number[][] = [];
let iliaTrack: number[][] = [];
let iliaHead: number[][] = [[0, 0]];

function buildTimeline(): void {
  cues = [];
  sfx.length = 0;

  // --- intro: two friends, a reasonable request
  at(0, () => { merab.play('idle', { fade: 0 }); ilia.play('idle', { fade: 0, at: 0.9 }); });
  sfx.push({ t: 0.25, type: 'pop' }, { t: 1.75, type: 'pop' }, { t: T.card1, type: 'card' });

  // --- barrage 1: Merab chains his whole move list, Ilia slips all of it
  const chain1 = ['punch_combo', 'spartan_kick', 'jumping_punch', 'roundhouse', 'double_kick', 'flying_kick', 'knee_strike'];
  at(T.card1, () => { merab.play('run', { fade: 0 }); ilia.play('dodge', { fade: 0, ts: 1.15 }); });
  let t = T.rush + 0.25;
  for (let i = 0; t < T.card2; i++) {
    const k = chain1[i % chain1.length], ts = 1.45;
    at(t, () => merab.play(k, { once: true, ts, fade: 0.1 }));
    const d = merab.dur(k) / ts;
    for (let w = t + d * 0.3; w < Math.min(t + d, T.card2) - 0.1; w += 0.34) sfx.push({ t: w, type: 'whoosh' });
    t += d - 0.1;
  }
  sfx.push({ t: T.card2, type: 'card' });

  // --- barrage 2: 45 minutes in. Ilia has stopped moving; Merab has not.
  const chain2 = ['punch_combo', 'elbow_strike', 'punch_combo_3', 'knee_strike', 'punch_combo_5', 'roundhouse', 'punch_combo'];
  at(T.card2, () => { ilia.play('idle', { fade: 0 }); merab.play('punch_combo', { fade: 0, ts: 2.1 }); });
  t = T.air;
  for (let i = 0; t < T.punch + 1; i++) {
    const k = chain2[i % chain2.length], ts = 2.1;
    at(t, () => merab.play(k, { once: true, ts, fade: 0.08 }));
    const d = merab.dur(k) / ts;
    for (let w = t + 0.1; w < Math.min(t + d, T.snap) - 0.05; w += 0.2) sfx.push({ t: w, type: 'whoosh' });
    // inside the slow-motion window clip time runs ~10x slower than video time
    t += t >= T.snap - d ? 99 : d - 0.08;
  }
  sfx.push({ t: T.snap, type: 'stop' }, { t: T.snap + 0.3, type: 'pop' });

  // --- one punch. PUNCH_CLIP's contact lands PUNCH_HIT seconds into the clip.
  at(T.punch, () => ilia.play(PUNCH_CLIP, { once: true, fade: 0.12, at: PUNCH_FROM }));
  impactT = T.punch + (PUNCH_HIT - PUNCH_FROM);
  at(impactT, () => merab.play('knock_down', { once: true, fade: 0.06 }));
  sfx.push({ t: T.punch, type: 'whooshBig' }, { t: impactT, type: 'impact' }, { t: impactT + 1.5, type: 'bodyfall' },
    { t: impactT + 1.75, type: 'bell' });

  // --- Ilia turns to the camera and celebrates
  at(T.cheer - 0.5, () => ilia.play('chest_pound', { fade: 0.35 }));
  sfx.push({ t: T.cheer + 0.1, type: 'voice_ilia' });

  // --- ...and behind him Merab un-falls
  at(T.rise, () => merab.play('knock_down', { once: true, ts: -1.9, fade: 0.05 }));
  at(T.rise + 1.15, () => merab.play('idle', { fade: 0.25 }));
  at(T.rise + 1.3, () => ilia.play('idle', { fade: 0.3 }));
  sfx.push({ t: T.rise, type: 'rise' }, { t: T.rise + 1.2, type: 'pop' });

  // --- chase
  at(T.chase - 0.25, () => ilia.play('run', { fade: 0.15, ts: 1.5 }));
  at(T.chase + 0.15, () => merab.play('run', { fade: 0.2, ts: 1.25 }));
  sfx.push({ t: T.chase - 0.25, type: 'whooshBig' }, { t: T.chase + 0.4, type: 'voice_merab' }, { t: T.endCard, type: 'card' });

  cues.sort((a, b) => a.t - b.t);
  sfx.sort((a, b) => a.t - b.t);

  // Merab falls backwards (-X) from where he was hit; fx is where he lies.
  const hx = -0.42, ix = 0.42;
  merabTrack = [
    [0, -0.62, 0, YAW_R],
    [T.card1, -1.6, 0, YAW_R], [T.rush + 0.3, -0.6, 0, YAW_R],
    [T.card2 - 0.01, 0.3, 0, YAW_R],
    [T.card2, hx - 0.25, 0, YAW_R], [T.punch, hx, 0, YAW_R],
    [T.end, hx, 0.02, YAW_R],
  ];
  iliaTrack = [
    [0, 0.62, 0, YAW_L],
    [T.card1, 0.72, 0, YAW_L], [T.rush + 0.3, 0.72, 0, YAW_L],
    [T.card2 - 0.01, 1.62, 0, YAW_L],
    [T.card2, 1.05, 0.25, YAW_L], [T.snap, 1.05, 0.25, YAW_L],
    [T.punch, 1.0, 0.1, YAW_L], [T.punch + 0.35, ix, 0, YAW_L],
    [T.cheer - 0.7, ix, 0, YAW_L], [T.cheer + 0.1, ix + 0.35, 0.5, 0.55],
    [T.end, ix + 0.35, 0.5, 0.55],
  ];
  // the slow look over the shoulder
  iliaHead = [[T.rise + 1.2, 0], [T.rise + 1.9, -1.15], [T.chase - 0.35, -1.15], [T.chase - 0.1, 0]];
}

// Ilia's knockout shot: which clip, where to enter it, and when it connects.
const PUNCH_CLIP = 'hook';
const PUNCH_FROM = 0.0;
const PUNCH_HIT = 0.48;

// ---------- camera: one entry per shot, hard cuts between them ----------
interface Shot { t: number; p0: number[]; p1: number[]; l0: number[]; l1: number[]; fov?: number; follow?: 'mid' | 'ilia' | 'merab'; }
const shots: Shot[] = [
  // intro two-shot, slow push in
  { t: 0, p0: [0, 1.35, 4.9], p1: [0, 1.3, 4.4], l0: [0, 1.3, 0], l1: [0, 1.3, 0], fov: 43 },
  // barrage 1: side, then low from Ilia's corner, then high three-quarter
  { t: T.card1, p0: [0, 1.3, 4.9], p1: [0, 1.3, 4.5], l0: [0, 1.3, 0], l1: [0, 1.3, 0], follow: 'mid' },
  { t: 6.3, p0: [2.5, 0.5, 3.1], p1: [2.1, 0.55, 3.4], l0: [-0.1, 1.4, 0], l1: [-0.1, 1.4, 0], follow: 'mid', fov: 46 },
  { t: 8.3, p0: [1.0, 2.0, 4.3], p1: [0.7, 1.9, 4.0], l0: [0, 1.2, 0], l1: [0, 1.2, 0], follow: 'mid', fov: 50 },
  // barrage 2: wide, then a slow push on Ilia's face
  { t: T.card2, p0: [0.2, 1.4, 4.8], p1: [0.2, 1.35, 4.5], l0: [0.2, 1.4, 0], l1: [0.2, 1.4, 0], fov: 52 },
  { t: 13.0, p0: [-0.3, 1.6, 2.7], p1: [0.1, 1.62, 2.0], l0: [0.95, 1.65, 0.25], l1: [1.0, 1.68, 0.25], fov: 34 },
  // the punch, low and close
  { t: T.punch, p0: [0.5, 0.8, 3.8], p1: [-0.7, 0.9, 4.0], l0: [0, 1.3, 0], l1: [-1.2, 0.75, 0], fov: 44 },
  // celebration: Ilia to camera, Merab on the canvas behind him
  { t: T.cheer - 0.5, p0: [2.3, 1.1, 3.6], p1: [2.1, 1.2, 3.3], l0: [0.25, 1.35, 0.2], l1: [0.2, 1.4, 0.2], fov: 44 },
  // chase: locked-off wide, they run straight past the lens
  { t: T.chase - 0.3, p0: [0, 2.3, 4.7], p1: [0, 2.6, 4.7], l0: [0, 0.75, 0], l1: [0, 0.65, 0], fov: 56 },
];

const _look = new THREE.Vector3();
function placeCamera(t: number): void {
  let i = 0;
  while (i + 1 < shots.length && shots[i + 1].t <= t) i++;
  const s = shots[i];
  const endT = i + 1 < shots.length ? shots[i + 1].t : T.end;
  const u = span(t, s.t, endT);
  let ox = 0;
  if (s.follow === 'mid') ox = (merab.root.position.x + ilia.root.position.x) / 2;
  camera.position.set(lerp(s.p0[0], s.p1[0], u) + ox, lerp(s.p0[1], s.p1[1], u), lerp(s.p0[2], s.p1[2], u));
  _look.set(lerp(s.l0[0], s.l1[0], u) + ox, lerp(s.l0[1], s.l1[1], u), lerp(s.l0[2], s.l1[2], u));
  camera.fov = s.fov ?? 40;
  // impact shake: decaying, deterministic
  const k = t - impactT;
  if (k >= 0 && k < 0.7) {
    const a = 0.09 * (1 - k / 0.7) ** 2;
    camera.position.x += Math.sin(k * 91) * a;
    camera.position.y += Math.sin(k * 127 + 1) * a;
  }
  camera.updateProjectionMatrix();
  camera.lookAt(_look);
  faceFill.position.copy(camera.position);
  faceFill.target.position.copy(_look);
}

// ---------- overlays ----------
interface Cap { a: number; b: number; who?: 'merab' | 'ilia'; text: string; }
const caps: Cap[] = [
  { a: 0.25, b: 1.7, who: 'ilia', text: 'just light sparring today, ok?' },
  { a: 1.75, b: T.card1, who: 'merab', text: 'of course brother. light.' },
  { a: 5.2, b: 7.0, who: 'ilia', text: 'Merab. LIGHT.' },
  { a: 7.3, b: 9.9, who: 'merab', text: 'this IS light' },
  { a: 11.4, b: 13.0, who: 'ilia', text: "he's not even aiming at me anymore" },
  { a: 13.2, b: 14.9, who: 'merab', text: 'almost warmed up!' },
  { a: T.snap + 0.3, b: T.punch + 0.5, who: 'ilia', text: 'ok. my turn.' },
  { a: T.cheer + 0.2, b: T.rise + 0.5, who: 'ilia', text: 'finally. peace.' },
  { a: T.rise + 1.2, b: T.chase - 0.1, who: 'merab', text: 'good warm-up! round 2?' },
  { a: T.chase + 0.2, b: T.endCard, text: 'Ilia has chosen cardio' },
];
const NAMES = { merab: 'Merab', ilia: 'Ilia' };

const elTitle = $('#title'), elHud = $('#hud'), elCap = $('#cap'), elBig = $('#big');
const elCard = $('#card'), elCardText = $('#card div'), elFlash = $('#flash'), elEnd = $('#end');
let capShown = -1;

function pop(age: number): number {           // 0.7 -> 1.08 -> 1 scale-in
  if (age < 0.09) return lerp(0.7, 1.08, age / 0.09);
  if (age < 0.16) return lerp(1.08, 1, (age - 0.09) / 0.07);
  return 1;
}

function drawOverlays(t: number): void {
  // persistent meme title, hidden for the knockout and the end card
  const titleOn = t < T.snap || (t >= T.cheer && t < T.endCard);
  elTitle.style.opacity = titleOn ? '1' : '0';

  // title cards
  const c1 = t >= T.card1 && t < T.rush, c2 = t >= T.card2 && t < T.air;
  elCard.style.display = c1 || c2 ? 'block' : 'none';
  if (c1) elCardText.innerHTML = '0.4 seconds<small>later</small>';
  if (c2) elCardText.innerHTML = '45 minutes<small>later</small>';

  // HUD: strikes thrown / landed, and Ilia's patience draining
  const hudOn = (t >= T.rush && t < T.card2) || (t >= T.air && t < T.punch);
  elHud.style.display = hudOn ? 'block' : 'none';
  if (hudOn) {
    const late = t >= T.air;
    const thrown = late ? 9420 + Math.floor(span(t, T.air, T.snap) * 578) : Math.floor(span(t, T.rush, T.card2) ** 1.3 * 214);
    const pat = late ? lerp(0.34, 0, span(t, T.air, T.snap)) : lerp(1, 0.58, span(t, T.rush, T.card2));
    const col = pat > 0.5 ? '#37e06b' : pat > 0.2 ? '#ffb02e' : '#ff3b4d';
    const jit = pat < 0.2 ? Math.sin(t * 70) * 5 * (1 - pat / 0.2) : 0;
    elHud.innerHTML =
      `<div class="row">MERAB STRIKES THROWN <span class="num">${thrown.toLocaleString('en-US')}</span></div><br>` +
      `<div class="row">LANDED <span class="num zero">0</span></div><br>` +
      `<div class="row" style="transform:translateX(${jit.toFixed(1)}px)">ILIA'S PATIENCE<div id="bar"><div id="barFill" style="width:${(pat * 100).toFixed(1)}%;background:${col}"></div></div></div>`;
  }

  // dialogue captions
  let idx = -1;
  for (let i = 0; i < caps.length; i++) if (t >= caps[i].a && t < caps[i].b) idx = i;
  if (idx !== capShown) {
    capShown = idx;
    if (idx < 0) elCap.innerHTML = '';
    else {
      const c = caps[idx];
      elCap.innerHTML = (c.who ? `<span class="who ${c.who}">${NAMES[c.who]}:</span>` : '') + c.text;
    }
  }
  if (idx >= 0) elCap.style.transform = `scale(${pop(t - caps[idx].a).toFixed(3)})`;

  // ONE. PUNCH.
  const k = t - impactT;
  if (k >= 0 && k < 2.0) {
    elBig.style.display = 'block';
    elBig.innerHTML = k < 0.55 ? 'ONE.' : 'ONE.<br>PUNCH.';
    const age = k < 0.55 ? k : k - 0.55;
    elBig.style.transform = `scale(${lerp(1.6, 1, smooth(age / 0.12)).toFixed(3)}) rotate(-4deg)`;
  } else elBig.style.display = 'none';
  elFlash.style.opacity = k >= 0 && k < 0.3 ? String(0.7 * (1 - k / 0.3) ** 2) : '0';

  // end card over the empty octagon
  if (t >= T.endCard) {
    elEnd.style.display = 'block';
    elEnd.style.transform = `scale(${pop(t - T.endCard).toFixed(3)})`;
  } else elEnd.style.display = 'none';
}

// ---------- stepping ----------
let time = 0, cursor = 0;

// The chase is laps of the cage: Ilia in front, Merab a fixed gap behind, forever.
const LAP_R = 1.45, LAP_W = 2.9;
function lap(base: number[], t: number, t0: number, lag: number): number[] {
  if (t < t0) return base;
  const th0 = Math.atan2(base[1], base[0]);
  const th = th0 + LAP_W * Math.max(0, t - t0 - 0.12) - lag * smooth(span(t, t0, t0 + 0.9));
  const u = smooth(span(t, t0, t0 + 0.7));
  const r = lerp(Math.hypot(base[0], base[1]), LAP_R, u);
  const yaw = Math.atan2(-Math.sin(th), Math.cos(th));
  let d = yaw - base[2];
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return [r * Math.cos(th), r * Math.sin(th), base[2] + d * smooth(span(t, t0, t0 + 0.3))];
}

function applyTracks(t: number): void {
  const m = lap(track(merabTrack, t), t, T.chase + 0.15, 2.5), i = lap(track(iliaTrack, t), t, T.chase - 0.25, 0);
  merab.root.position.set(m[0], 0, m[1]);
  merab.root.rotation.y = m[2];
  ilia.root.position.set(i[0], 0, i[1]);
  ilia.root.rotation.y = i[2];
  ilia.headYaw = track(iliaHead, t)[0];
}

function advance(dt: number): void {
  while (cursor < cues.length && cues[cursor].t <= time + 1e-6) cues[cursor++].run();
  applyTracks(time);
  const s = speedAt(time);
  merab.update(dt * s);
  ilia.update(dt * s);
  time += dt;
}

function reset(): void {
  time = 0; cursor = 0; capShown = -1;
  merab.reset(); ilia.reset();
}

/** render video frame n (frames must be requested in order, or after seek) */
function frame(n: number): void {
  const t = n / FPS;
  if (t < time - 1e-6) reset();
  while (time < t - 1e-6) advance(1 / FPS);
  // run this frame's cues + pose at exactly t without consuming time
  while (cursor < cues.length && cues[cursor].t <= t + 1e-6) cues[cursor++].run();
  applyTracks(t);
  merab.update(0); ilia.update(0);
  placeCamera(t);
  drawOverlays(t);
  renderer.render(scene, camera);
}

// ---------- boot ----------
elTitle.innerHTML = 'POV: you asked Merab for<br><b>&ldquo;light sparring&rdquo;</b>';
elEnd.innerHTML = 'Merab&rsquo;s cardio:<br><b>still undefeated</b><small>follow for round 2</small>';
elEnd.style.display = 'none';

declare global { interface Window { __reel: unknown; } }

loadAssets(FIGHTERS).then(async ({ models, clipSets, octagon }) => {
  octagon.scale.setScalar(6.0);
  scene.add(octagon);
  octagon.updateMatrixWorld(true);
  const hits = new THREE.Raycaster(new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, -1, 0)).intersectObject(octagon, true);
  if (hits.length) octagon.position.y -= hits[0].point.y;

  // FIGHTERS order is load-bearing: 0 = Merab, 1 = Ilia, both on the athletic rig
  const clips = clipSets['athletic'];
  merab = new Actor(models[0], clips);
  ilia = new Actor(models[1], clips);
  buildTimeline();
  await document.fonts.ready;
  window.__reel = {
    fps: FPS, frames: Math.round(T.end * FPS), sfx, T, frame,
    clips: Object.fromEntries(Object.entries(clips).map(([k, c]) => [k, c.duration])),
    /** debug: freeze one fighter mid-clip, alone, for contact sheets */
    pose(who: 'merab' | 'ilia', key: string, ct: number, yaw = 0.6): void {
      const a = who === 'merab' ? merab : ilia, b = who === 'merab' ? ilia : merab;
      b.root.visible = false;
      a.reset();
      a.root.position.set(0, 0, 0);
      a.root.rotation.y = yaw;
      a.play(key, { fade: 0, at: ct });
      a.current!.paused = true;
      a.mixer.update(0);
      camera.position.set(0, 1.1, 4.4);
      camera.fov = 40;
      camera.updateProjectionMatrix();
      camera.lookAt(0, 0.95, 0);
      for (const e of [elTitle, elHud, elCap, elBig, elCard, elEnd]) e.style.display = 'none';
      renderer.render(scene, camera);
    },
  };
}).catch(e => { document.body.textContent = String(e?.stack || e); });
