const DEFAULT_BPM = 160;
const DEFAULT_BEATS = 32;
const MIN_INTERVAL = 60_000 / 300;
const MAX_INTERVAL = 60_000 / 45;
const TEMPO_HISTORY = 7;
const HINT_KEY = 'mygo.wotagei.bpm-hint-seen';
const BODY_SCALE = .59;
const DEPTH = [0, 0, -.08, -.115, -.16, -.215, .025, .025, -.075, -.075, 0, 0];

const toggle = document.querySelector('#wotageiToggle');
const actions = document.querySelector('#wotageiActions');
const more = document.querySelector('#wotageiMore');
const library = document.querySelector('#wotageiLibrary');
const hint = document.querySelector('#wotageiBpmHint');
const tempo = document.querySelector('#wotageiTempo');
const beats = document.querySelector('#wotageiBeats');
const status = document.querySelector('#wotageiStatus');
const names = {
  raisnake: ['雷蛇', '雷蛇'],
  longmao: ['龙茅', '龍茅'],
  muramasa: ['村正', '村正'],
  romance: ['罗曼斯', 'ロマンス'],
};
let poses;
let loading;
let loadFailed = false;
let requested;
let active;
let queued;
let elapsedBeats = 0;
let lastUpdate = 0;
let cycleBeats = DEFAULT_BEATS;
let lastTap;
let bpm;
let hintSeen = false;
try { hintSeen = localStorage.getItem(HINT_KEY) === '1'; } catch {}
const intervals = [];

function japanese() {
  return document.documentElement.lang === 'ja';
}

function name(id) {
  return names[id]?.[japanese() ? 1 : 0] ?? poses[id].label;
}

function setStatus(message) {
  if (status.value !== message) status.value = message;
}

function updateActions() {
  const ja = japanese();
  for (const button of actions.querySelectorAll('[data-technique]')) {
    const id = button.dataset.technique;
    button.textContent = name(id);
    button.setAttribute('aria-pressed', String(active?.id === id));
    button.classList.toggle('queued', queued === id);
  }
  toggle.textContent = ja ? 'ヲタ芸' : '地下艺';
  actions.setAttribute('aria-label', toggle.textContent);
  const libraryName = ja ? 'すべての技' : '全部技';
  more.setAttribute('aria-label', libraryName);
  more.title = libraryName;
  library.setAttribute('aria-label', libraryName);
  const hintText = ja ? 'R / U または振りボタンを拍に合わせて3回以上押すと BPM を測れます。' : '跟着节拍按 R / U 或左右挥棒键，至少三次就能测出 BPM。';
  if (hint.textContent !== hintText) hint.textContent = hintText;
  tempo.title = ja ? '振りで BPM 測定・押すとリセット' : '挥棒测 BPM，点此清空';
  tempo.textContent = (bpm === undefined ? '—' : bpm.toFixed(1)) + ' BPM';
  if (loadFailed) setStatus(ja ? '読込失敗・開き直して再試行' : '动作加载失败，重新打开可重试');
  else if (loading) setStatus(ja ? '読み込み中' : '加载中');
  else if (queued) setStatus((ja ? '次 ' : '接 ') + name(queued));
  else if (active) setStatus((ja ? '再生中 ' : '正在打 ') + name(active.id));
  else setStatus('');
}

function start(id) {
  active = { id, frames: poses[id].frames, beats: cycleBeats };
  if (bpm === undefined && !hintSeen) {
    hintSeen = true;
    try { localStorage.setItem(HINT_KEY, '1'); } catch {}
    hint.hidden = false;
    setTimeout(() => { hint.hidden = true; }, 6500);
  }
}

function advance(now) {
  if (!active || now <= lastUpdate) return;
  elapsedBeats += (now - lastUpdate) * (bpm ?? DEFAULT_BPM) / 60_000;
  lastUpdate = now;
  if (elapsedBeats < active.beats) return;

  elapsedBeats -= active.beats;
  active = undefined;
  if (queued) {
    start(queued);
    queued = undefined;
    if (elapsedBeats >= active.beats) active = undefined;
  }
  updateActions();
}

async function loadPoses() {
  try {
    const response = await fetch(new URL('./wotagei-poses.json?v=4', import.meta.url));
    if (!response.ok) throw new Error('HTTP ' + response.status);
    poses = (await response.json()).techniques;
    for (const id of Object.keys(poses)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'b';
      button.dataset.technique = id;
      library.append(button);
    }
    const id = requested;
    requested = undefined;
    if (id) selectTechnique(id);
  } catch (error) {
    requested = undefined;
    queued = undefined;
    loadFailed = true;
    console.error('Wotagei motion:', error);
  } finally {
    loading = undefined;
    updateActions();
  }
}

function ensurePoses() {
  if (poses || loading) return;
  loadFailed = false;
  loading = loadPoses();
  updateActions();
}

function setLibraryOpen(open) {
  library.hidden = !open;
  more.setAttribute('aria-expanded', String(open));
  if (open) ensurePoses();
}

function selectTechnique(id) {
  if (!poses) {
    if (requested) queued = id;
    else requested = id;
    ensurePoses();
  } else {
    const now = performance.now();
    advance(now);
    if (active) {
      queued = id;
    } else {
      elapsedBeats = 0;
      lastUpdate = now;
      start(id);
    }
  }
  updateActions();
}

function acceptTap(now) {
  const interval = now - (lastTap ?? -Infinity);
  if (interval < MIN_INTERVAL) return;
  advance(now);
  lastTap = now;
  if (interval > MAX_INTERVAL) {
    intervals.length = 0;
  } else {
    intervals.push(interval);
    if (intervals.length > TEMPO_HISTORY) intervals.shift();
    if (intervals.length >= 2) {
      const sorted = [...intervals].sort((a, b) => a - b);
      const period = (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
      bpm = 60_000 / period;
      hint.hidden = true;
    }
  }
  updateActions();
}

function midpoint(a, b) {
  return a.map((value, axis) => (value + b[axis]) * .5);
}

// COCO image coordinates are front-facing and y-down. Map to the player
// facing the stage and ground the lower ankle. Depth is a fixed rig offset.
function pose(now, playerX, elevation, playerZ) {
  advance(now);
  if (!active) return null;

  const { frames, beats: length } = active;
  const frame = elapsedBeats / length * (frames.length - 1);
  const first = frames[Math.floor(frame)];
  const next = frames[Math.ceil(frame)];
  const weight = frame % 1;
  const positions = first.map((point, joint) =>
    point.map((value, axis) => value + (next[joint][axis] - value) * weight));
  const heel = Math.max(positions[10][1], positions[11][1]);
  const points = positions.map(([x, y], joint) => [
    playerX - x * BODY_SCALE,
    elevation + .05 + (heel - y) * BODY_SCALE,
    playerZ + DEPTH[joint],
  ]);
  return { points, hip: midpoint(points[6], points[7]), chest: midpoint(points[0], points[1]) };
}

actions.addEventListener('click', event => {
  const button = event.target.closest('[data-technique]');
  if (!button) return;
  if (library.contains(button)) {
    setLibraryOpen(false);
    more.focus();
  }
  selectTechnique(button.dataset.technique);
});
more.addEventListener('click', () => setLibraryOpen(library.hidden));
toggle.addEventListener('click', () => {
  actions.hidden = !actions.hidden;
  if (actions.hidden) setLibraryOpen(false);
  toggle.setAttribute('aria-expanded', String(!actions.hidden));
});
tempo.addEventListener('click', () => {
  advance(performance.now());
  lastTap = undefined;
  bpm = undefined;
  intervals.length = 0;
  updateActions();
});
beats.addEventListener('change', () => {
  cycleBeats = beats.value === '' ? DEFAULT_BEATS : Math.round(Math.max(1, Math.min(128, beats.valueAsNumber)));
  beats.value = cycleBeats;
});
window.addEventListener('mygo:swing', event => acceptTap(event.detail));
window.addEventListener('langchange', updateActions);
window.mygoWotagei = { pose };
beats.value = DEFAULT_BEATS;
updateActions();
