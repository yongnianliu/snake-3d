import * as THREE from 'three';

/* =========================================================
 *  3D 贪吃蛇 — Three.js
 * ========================================================= */

const N = 20;                 // 棋盘边长（格）
const HALF = N / 2;
const BASE_TICK = 150;        // 初始每步毫秒
const MIN_TICK = 65;
const BONUS_EVERY = 5;        // 每吃 N 个普通果子出现一次金果
const BONUS_LIFETIME = 6000;  // 金果存在时长（ms）

const toWorld = (c) => c - HALF + 0.5;

/* ---------- DOM ---------- */
const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $('scene'),
  score: $('score'), length: $('length'), best: $('best'),
  overlay: $('overlay'),
  start: $('panel-start'), pause: $('panel-pause'), over: $('panel-over'),
  finalScore: $('final-score'), newRecord: $('new-record'),
  btnStart: $('btn-start'), btnRestart: $('btn-restart'), btnResume: $('btn-resume'),
  btnCamera: $('btn-camera'), btnPause: $('btn-pause'), btnSound: $('btn-sound'),
};

/* ---------- Renderer / Scene ---------- */
const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1a1f);
scene.fog = new THREE.Fog(0x0b1a1f, 30, 70);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
camera.position.set(0, 24, 18);

/* ---------- Lights ---------- */
scene.add(new THREE.HemisphereLight(0xcfeee6, 0x0d1d22, 0.75));
const sun = new THREE.DirectionalLight(0xfff1dc, 1.6);
sun.position.set(-10, 22, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 60 });
sun.shadow.bias = -0.0005;
sun.shadow.radius = 4;
scene.add(sun);

/* ---------- Board ---------- */
function makeBoardTexture() {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const cell = size / N;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      g.fillStyle = (i + j) % 2 ? '#17343a' : '#1b3c42';
      g.fillRect(i * cell, j * cell, cell, cell);
    }
  }
  // 轻微噪点纹理
  const img = g.getImageData(0, 0, size, size);
  for (let k = 0; k < img.data.length; k += 4) {
    const n = (Math.random() - 0.5) * 10;
    img.data[k] += n; img.data[k + 1] += n; img.data[k + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const board = new THREE.Group();
scene.add(board);

const base = new THREE.Mesh(
  new THREE.BoxGeometry(N + 1.2, 1.2, N + 1.2),
  new THREE.MeshStandardMaterial({ color: 0x0f2328, roughness: 0.85 })
);
base.position.y = -0.6;
base.receiveShadow = true;
board.add(base);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(N, N),
  new THREE.MeshStandardMaterial({ map: makeBoardTexture(), roughness: 0.9 })
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = 0.001;
floor.receiveShadow = true;
board.add(floor);

// 围墙
const wallMat = new THREE.MeshStandardMaterial({ color: 0x2c5a60, roughness: 0.55, metalness: 0.1 });
const wallH = 0.7, wallT = 0.6;
[
  [N + wallT * 2, wallT, 0, -HALF - wallT / 2],
  [N + wallT * 2, wallT, 0, HALF + wallT / 2],
  [wallT, N, -HALF - wallT / 2, 0],
  [wallT, N, HALF + wallT / 2, 0],
].forEach(([w, d, x, z]) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), wallMat);
  m.position.set(x, wallH / 2, z);
  m.castShadow = true; m.receiveShadow = true;
  board.add(m);
});

// 远处的漂浮装饰方块，增加景深
const decoGeo = new THREE.BoxGeometry(1, 1, 1);
const decoMat = new THREE.MeshStandardMaterial({ color: 0x1d3f45, roughness: 1 });
const decos = [];
for (let i = 0; i < 40; i++) {
  const m = new THREE.Mesh(decoGeo, decoMat);
  const a = Math.random() * Math.PI * 2;
  const r = 18 + Math.random() * 22;
  const s = 0.4 + Math.random() * 1.6;
  m.scale.setScalar(s);
  m.position.set(Math.cos(a) * r, -4 - Math.random() * 10, Math.sin(a) * r);
  m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
  m.userData.speed = 0.1 + Math.random() * 0.3;
  m.userData.y0 = m.position.y;
  scene.add(m);
  decos.push(m);
}

/* ---------- Snake visuals ---------- */
const segGeo = new THREE.BoxGeometry(0.84, 0.84, 0.84);
const headGeo = new THREE.BoxGeometry(0.96, 0.9, 0.96);
const segMeshes = [];

function segColor(i, len) {
  const t = len <= 1 ? 0 : i / (len - 1);
  return new THREE.Color().setHSL(0.24 + t * 0.2, 0.75, 0.55 - t * 0.17);
}

function createHead() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xa6e34a, roughness: 0.35, metalness: 0.05 });
  const head = new THREE.Mesh(headGeo, mat);
  head.castShadow = true;
  const eyeW = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
  const eyeB = new THREE.MeshStandardMaterial({ color: 0x0b1a1f, roughness: 0.2 });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), eyeW);
    eye.position.set(s * 0.24, 0.22, -0.42);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), eyeB);
    pupil.position.set(0, 0.02, -0.1);
    eye.add(pupil);
    head.add(eye);
  }
  return head;
}

function ensureSegments(len) {
  while (segMeshes.length < len) {
    const i = segMeshes.length;
    const mesh = i === 0
      ? createHead()
      : new THREE.Mesh(segGeo, new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.05 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    segMeshes.push(mesh);
  }
  while (segMeshes.length > len) {
    const m = segMeshes.pop();
    scene.remove(m);
    if (m !== segMeshes[0]) m.material.dispose();
  }
  for (let i = 1; i < segMeshes.length; i++) segMeshes[i].material.color.copy(segColor(i, len));
}

/* ---------- Food ---------- */
function makeFood(color, emissive, size) {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(size, 1),
    new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 1.2, roughness: 0.25, flatShading: true })
  );
  core.castShadow = true;
  g.add(core);
  const light = new THREE.PointLight(emissive, 6, 5, 2);
  light.position.y = 0.4;
  g.add(light);
  g.userData.core = core;
  scene.add(g);
  return g;
}
const food = makeFood(0xff6a4d, 0xff3d1f, 0.34);
const bonus = makeFood(0xffd34d, 0xffb300, 0.42);
bonus.visible = false;

/* ---------- Particles ---------- */
const particles = [];
const partGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
function burst(pos, color, count = 22) {
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(partGeo, new THREE.MeshBasicMaterial({ color, transparent: true }));
    m.position.copy(pos);
    const a = Math.random() * Math.PI * 2;
    const sp = 2 + Math.random() * 4;
    m.userData.v = new THREE.Vector3(Math.cos(a) * sp, 3 + Math.random() * 4, Math.sin(a) * sp);
    m.userData.life = 1;
    scene.add(m);
    particles.push(m);
  }
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.userData.v.y -= 14 * dt;
    p.position.addScaledVector(p.userData.v, dt);
    p.rotation.x += dt * 6; p.rotation.y += dt * 5;
    p.userData.life -= dt * 1.4;
    p.material.opacity = Math.max(0, p.userData.life);
    if (p.userData.life <= 0 || p.position.y < -2) {
      scene.remove(p); p.material.dispose(); particles.splice(i, 1);
    }
  }
}

/* ---------- Audio ---------- */
let audioCtx = null;
let soundOn = localStorage.getItem('snake3d.sound') !== 'off';
function beep(freq, dur = 0.08, type = 'square', vol = 0.05, slide = 0) {
  if (!soundOn) return;
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    const t = audioCtx.currentTime;
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + dur);
  } catch { /* ignore */ }
}

/* ---------- Game state ---------- */
const state = {
  mode: 'menu',          // menu | playing | paused | over
  snake: [], from: [],
  dir: { x: 0, z: -1 },
  queue: [],
  food: { x: 0, z: 0 },
  bonus: null,           // { x, z, until }
  eaten: 0,
  score: 0,
  best: Number(localStorage.getItem('snake3d.best') || 0),
  tick: BASE_TICK,
  acc: 0,
  camMode: 'top',        // top | chase
  shake: 0,
  deathT: 0,
};
ui.best.textContent = state.best;

function occupied(x, z) { return state.snake.some((s) => s.x === x && s.z === z); }
function randomFree() {
  const free = [];
  for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) {
    if (!occupied(x, z) && !(state.food.x === x && state.food.z === z) &&
        !(state.bonus && state.bonus.x === x && state.bonus.z === z)) free.push({ x, z });
  }
  return free[(Math.random() * free.length) | 0];
}

function placeFood() {
  const p = randomFree();
  if (!p) return win();
  state.food = p;
  food.position.set(toWorld(p.x), 0.5, toWorld(p.z));
  food.scale.setScalar(0.01);
}

function resetGame() {
  const cx = HALF, cz = HALF + 3;
  state.snake = [{ x: cx, z: cz }, { x: cx, z: cz + 1 }, { x: cx, z: cz + 2 }];
  state.from = state.snake.map((s) => ({ ...s }));
  state.dir = { x: 0, z: -1 };
  state.queue = [];
  state.bonus = null;
  bonus.visible = false;
  state.eaten = 0;
  state.score = 0;
  state.tick = BASE_TICK;
  state.acc = 0;
  state.deathT = 0;
  state.food = { x: -1, z: -1 };
  ensureSegments(state.snake.length);
  segMeshes.forEach((m) => m.scale.setScalar(1));
  placeFood();
  updateHud();
}

function updateHud(bump) {
  ui.score.textContent = state.score;
  ui.length.textContent = state.snake.length;
  ui.best.textContent = Math.max(state.best, state.score);
  if (bump) {
    ui.score.classList.remove('bump');
    void ui.score.offsetWidth;
    ui.score.classList.add('bump');
    setTimeout(() => ui.score.classList.remove('bump'), 180);
  }
}

/* ---------- Input ---------- */
const lastDir = () => (state.queue.length ? state.queue[state.queue.length - 1] : state.dir);
function queueDir(d) {
  if (state.mode !== 'playing') return;
  const l = lastDir();
  if ((d.x === -l.x && d.z === -l.z) || (d.x === l.x && d.z === l.z)) return;
  if (state.queue.length < 3) state.queue.push(d);
}
function turn(side) { // -1 左, 1 右
  const l = lastDir();
  queueDir(side > 0 ? { x: -l.z, z: l.x } : { x: l.z, z: -l.x });
}
const DIRS = { up: { x: 0, z: -1 }, down: { x: 0, z: 1 }, left: { x: -1, z: 0 }, right: { x: 1, z: 0 } };

function handleDirection(name) {
  if (state.camMode === 'chase') {
    if (name === 'left') turn(-1);
    else if (name === 'right') turn(1);
  } else {
    queueDir(DIRS[name]);
  }
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  const map = { arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right' };
  if (map[k]) { e.preventDefault(); handleDirection(map[k]); return; }
  if (k === ' ' || k === 'p' || k === 'escape') { e.preventDefault(); togglePause(); }
  else if (k === 'c') toggleCamera();
  else if (k === 'm') toggleSound();
  else if (k === 'enter' && (state.mode === 'menu' || state.mode === 'over')) startGame();
});

let touchStart = null;
ui.canvas.addEventListener('pointerdown', (e) => { touchStart = { x: e.clientX, y: e.clientY }; });
ui.canvas.addEventListener('pointerup', (e) => {
  if (!touchStart) return;
  const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y;
  touchStart = null;
  if (Math.hypot(dx, dy) < 24) {
    // 轻点：追尾视角下左右半屏转向
    if (state.camMode === 'chase' && e.pointerType !== 'mouse') turn(e.clientX < innerWidth / 2 ? -1 : 1);
    return;
  }
  if (Math.abs(dx) > Math.abs(dy)) handleDirection(dx > 0 ? 'right' : 'left');
  else handleDirection(dy > 0 ? 'down' : 'up');
});

/* ---------- UI flow ---------- */
function showPanel(name) {
  ui.overlay.classList.toggle('hidden', !name);
  ui.start.classList.toggle('hidden', name !== 'start');
  ui.pause.classList.toggle('hidden', name !== 'pause');
  ui.over.classList.toggle('hidden', name !== 'over');
}

function startGame() {
  resetGame();
  state.mode = 'playing';
  showPanel(null);
  ui.btnPause.textContent = '暂停';
  beep(520, 0.08, 'triangle', 0.06, 300);
}

function togglePause() {
  if (state.mode === 'playing') {
    state.mode = 'paused'; showPanel('pause'); ui.btnPause.textContent = '继续';
  } else if (state.mode === 'paused') {
    state.mode = 'playing'; showPanel(null); ui.btnPause.textContent = '暂停';
  }
}

function toggleCamera() {
  state.camMode = state.camMode === 'top' ? 'chase' : 'top';
  ui.btnCamera.textContent = state.camMode === 'top' ? '视角 · 俯视' : '视角 · 追尾';
}

function toggleSound() {
  soundOn = !soundOn;
  localStorage.setItem('snake3d.sound', soundOn ? 'on' : 'off');
  ui.btnSound.textContent = soundOn ? '声音 · 开' : '声音 · 关';
}
ui.btnSound.textContent = soundOn ? '声音 · 开' : '声音 · 关';

function gameOver() {
  state.mode = 'over';
  state.shake = 0.6;
  state.deathT = 0;
  burst(segMeshes[0].position.clone(), 0xa6e34a, 40);
  beep(300, 0.5, 'sawtooth', 0.06, -250);
  const record = state.score > state.best;
  if (record) {
    state.best = state.score;
    localStorage.setItem('snake3d.best', state.best);
  }
  ui.finalScore.textContent = state.score;
  ui.newRecord.classList.toggle('hidden', !record);
  updateHud();
  setTimeout(() => state.mode === 'over' && showPanel('over'), 900);
}

function win() {
  state.score += 1000;
  gameOver();
}

ui.btnStart.addEventListener('click', startGame);
ui.btnRestart.addEventListener('click', startGame);
ui.btnResume.addEventListener('click', togglePause);
ui.btnPause.addEventListener('click', togglePause);
ui.btnCamera.addEventListener('click', toggleCamera);
ui.btnSound.addEventListener('click', toggleSound);

/* ---------- Simulation step ---------- */
function step() {
  if (state.queue.length) state.dir = state.queue.shift();
  const old = state.snake;
  const head = { x: old[0].x + state.dir.x, z: old[0].z + state.dir.z };

  // 撞墙
  if (head.x < 0 || head.x >= N || head.z < 0 || head.z >= N) return gameOver();

  const eatFood = head.x === state.food.x && head.z === state.food.z;
  const eatBonus = state.bonus && head.x === state.bonus.x && head.z === state.bonus.z;
  const grow = eatFood;

  // 撞自己（尾巴将要移开的那一格不算）
  const body = grow ? old : old.slice(0, -1);
  if (body.some((s) => s.x === head.x && s.z === head.z)) return gameOver();

  const next = [head, ...body];
  // 插值起点
  state.from = next.map((_, i) => (i === 0 ? old[0] : old[Math.min(i - 1, old.length - 1)]));
  if (grow) state.from[next.length - 1] = old[old.length - 1];
  state.snake = next;
  ensureSegments(next.length);

  if (eatFood) {
    state.eaten++;
    state.score += 10;
    state.tick = Math.max(MIN_TICK, state.tick - 3);
    burst(food.position.clone(), 0xff6a4d);
    beep(660, 0.07, 'square', 0.04, 440);
    if (state.eaten % BONUS_EVERY === 0 && !state.bonus) spawnBonus();
    placeFood();
    updateHud(true);
  }
  if (eatBonus) {
    state.score += 50;
    burst(bonus.position.clone(), 0xffd34d, 34);
    beep(880, 0.15, 'triangle', 0.06, 660);
    state.bonus = null;
    bonus.visible = false;
    updateHud(true);
  }
}

function spawnBonus() {
  const p = randomFree();
  if (!p) return;
  state.bonus = { ...p, until: performance.now() + BONUS_LIFETIME };
  bonus.position.set(toWorld(p.x), 0.55, toWorld(p.z));
  bonus.scale.setScalar(0.01);
  bonus.visible = true;
}

/* ---------- Rendering helpers ---------- */
const tmpA = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const camLook = new THREE.Vector3();
const lookCur = new THREE.Vector3(0, 0, 0);
let headYaw = 0;

function dirYaw(d) { return Math.atan2(-d.x, -d.z); }
function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function placeSnake(t) {
  const len = state.snake.length;
  const e = t * t * (3 - 2 * t); // smoothstep
  for (let i = 0; i < len; i++) {
    const a = state.from[i] || state.snake[i];
    const b = state.snake[i];
    const m = segMeshes[i];
    const x = toWorld(a.x + (b.x - a.x) * e);
    const z = toWorld(a.z + (b.z - a.z) * e);
    const bob = i === 0 ? 0 : Math.sin(performance.now() / 180 - i * 0.6) * 0.04;
    m.position.set(x, 0.45 + bob, z);
    if (i > 0) {
      const s = 1 - (i / Math.max(len, 8)) * 0.25;
      m.scale.setScalar(s);
    }
  }
}

function fitDistance() {
  const aspect = innerWidth / innerHeight;
  return aspect < 1 ? 1 + (1 - aspect) * 1.25 : 1;
}

function updateCamera(dt) {
  const head = segMeshes[0];
  if (state.camMode === 'chase' && head && state.mode !== 'menu') {
    const d = state.dir;
    camTarget.set(head.position.x - d.x * 6.5, 5.2, head.position.z - d.z * 6.5);
    camLook.set(head.position.x + d.x * 4, 0.4, head.position.z + d.z * 4);
  } else {
    const f = fitDistance();
    if (state.mode === 'menu') {
      const a = performance.now() / 6000;
      camTarget.set(Math.sin(a) * 22 * f, 18 * f, Math.cos(a) * 22 * f);
    } else {
      camTarget.set(0, 22 * f, 15 * f);
    }
    camLook.set(0, 0, state.mode === 'menu' ? 0 : 1);
  }
  const k = 1 - Math.pow(0.0025, dt);
  camera.position.lerp(camTarget, k);
  lookCur.lerp(camLook, k);
  if (state.shake > 0) {
    state.shake = Math.max(0, state.shake - dt);
    const s = state.shake * 0.6;
    camera.position.add(tmpA.set((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s));
  }
  camera.lookAt(lookCur);
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/* ---------- Main loop ---------- */
resetGame();
let last = performance.now();

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (state.mode === 'playing') {
    state.acc += dt * 1000;
    while (state.acc >= state.tick && state.mode === 'playing') {
      state.acc -= state.tick;
      step();
    }
    if (state.bonus && now > state.bonus.until) {
      state.bonus = null;
      bonus.visible = false;
    }
  }

  const t = state.mode === 'playing' ? Math.min(1, state.acc / state.tick) : 1;
  if (state.mode !== 'over') placeSnake(t);

  // 蛇头朝向
  if (segMeshes[0]) {
    headYaw = lerpAngle(headYaw, dirYaw(state.dir), 1 - Math.pow(0.0001, dt));
    segMeshes[0].rotation.y = headYaw;
  }

  // 死亡动画：身体依次缩小
  if (state.mode === 'over') {
    state.deathT += dt;
    segMeshes.forEach((m, i) => {
      const k = Math.max(0, 1 - Math.max(0, state.deathT * 4 - i * 0.15));
      m.scale.setScalar(Math.max(0.001, k));
    });
  }

  // 果子动画
  const time = now / 1000;
  food.scale.lerp(tmpA.setScalar(1), 1 - Math.pow(0.001, dt));
  food.position.y = 0.55 + Math.sin(time * 3) * 0.12;
  food.userData.core.rotation.set(time * 0.8, time * 1.3, 0);
  if (bonus.visible && state.bonus) {
    const left = (state.bonus.until - now) / BONUS_LIFETIME;
    const blink = left < 0.3 ? (Math.sin(time * 30) > 0 ? 1 : 0.4) : 1;
    bonus.scale.lerp(tmpA.setScalar(blink), 1 - Math.pow(0.001, dt));
    bonus.position.y = 0.6 + Math.sin(time * 4) * 0.15;
    bonus.userData.core.rotation.set(time * 1.6, time * 2.2, 0);
  }

  decos.forEach((m) => {
    m.rotation.y += dt * m.userData.speed;
    m.position.y = m.userData.y0 + Math.sin(time * m.userData.speed + m.position.x) * 0.6;
  });

  updateParticles(dt);
  updateCamera(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
