const DEFAULT_BPM = 160;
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
  beats.value = active ? active.beats + ' 拍' : '— 拍';
  if (loadFailed) setStatus(ja ? '読込失敗・開き直して再試行' : '动作加载失败，重新打开可重试');
  else if (loading) setStatus(ja ? '読み込み中' : '加载中');
  else if (queued) setStatus((ja ? '次 ' : '接 ') + name(queued));
  else if (active) setStatus((ja ? '再生中 ' : '正在打 ') + name(active.id));
  else setStatus('');
}

function start(id) {
  active = { id, ...poses[id] };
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
    const response = await fetch(new URL('./wotagei-poses.json?v=5', import.meta.url));
    if (!response.ok) throw new Error('HTTP ' + response.status);
    poses = (await response.json()).techniques;
    for (const [id, motion] of Object.entries(poses)) {
      motion.turns = id === 'extra-印度舞';
      motion.frames = fixArmIdentity(motion.frames, motion.turns);
      motion.stance = trackStance(motion.frames, motion.turns);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'b';
      button.dataset.technique = id;
      button.title = motion.beats + ' 拍';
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

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// Solve elbow and wrist associations over the whole clip. Crossing hands is
// allowed: a switch needs shorter anatomical links or better time continuity.
function fixArmIdentity(frames, turns) {
  let costs = [0, 0, 0, 0];
  const history = [];
  for (const source of frames) {
    const reverse = !turns && source[0][0] < source[1][0];
    const shoulders = reverse ? [source[1], source[0]] : source.slice(0, 2);
    const options = [];
    const previous = history[history.length - 1]?.options;
    const back = [];
    const next = [];
    for (let state = 0; state < 4; state++) {
      const elbowSwap = Boolean(state & 1) !== reverse;
      const wristSwap = Boolean(state & 2) !== reverse;
      const points = [...shoulders, source[elbowSwap ? 3 : 2], source[elbowSwap ? 2 : 3],
        source[wristSwap ? 5 : 4], source[wristSwap ? 4 : 5], ...source.slice(6)];
      const excess = (a, b) => Math.max(0, distance(points[a], points[b]) - .65) ** 2;
      const shape = 1.7 * (excess(0, 2) + excess(1, 3) + excess(2, 4) + excess(3, 5));
      let best = Infinity;
      for (let prior = 0; prior < 4; prior++) {
        const movement = previous ? [2, 3, 4, 5].reduce((sum, i) =>
          sum + Math.min(2, distance(points[i], previous[prior][i]) ** 2), 0) : 0;
        const value = costs[prior] + .85 * movement + (state === prior ? 0 : .06);
        if (value < best) { best = value; back[state] = prior; }
      }
      options.push(points);
      next.push(best + shape + (state === 0 ? 0 : .075));
    }
    costs = next;
    history.push({options, back});
  }
  let state = costs.indexOf(Math.min(...costs));
  return history.reverse().map(({options, back}) => {
    const result = options[state];
    state = back[state];
    return result;
  }).reverse();
}

function turnAngle(frames, frame) {
  const aperture = (index) => {
    const joints = frames[Math.min(frames.length - 1, Math.max(0, index))];
    return (joints[0][0] - joints[1][0]) * .65 + (joints[6][0] - joints[7][0]) * .35;
  };
  const index = Math.floor(frame);
  const weight = frame - index;
  const facing = offset => (aperture(offset - 1) + 2 * aperture(offset) + aperture(offset + 1)) / 4;
  const width = facing(index) * (1 - weight) + facing(index + 1) * weight;
  return Math.acos(Math.max(-1, Math.min(1, width / .32)));
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

function trackStance(frames, turns) {
  const raw = frames.map((frame, index) => {
    const angle = turns ? turnAngle(frames, index) : 0;
    const front = Math.cos(angle);
    const pair = (a, b) => [frame[a], frame[b]].sort((l, r) => (r[0] - l[0]) * Math.sign(front));
    const [kneeL, kneeR] = pair(8, 9);
    const [footL, footR] = pair(10, 11);
    const ground = Math.max(footL[1], footR[1]);
    const lateral = point => -point[0] * front;
    return [ground, (lateral(footL) + lateral(footR)) / 2,
      lateral(kneeL), lateral(kneeR), ground - kneeL[1], ground - kneeR[1],
      lateral(footL), lateral(footR), ground - footL[1], ground - footR[1]];
  });
  const center = raw[0].map((_, joint) => median(raw.map(frame => frame[joint])));
  // The median removes one- or two-frame jumps without freezing sustained bends.
  const filtered = raw.map((frame, index) => frame.map((_, joint) =>
    median(raw.slice(Math.max(0, index - 2), index + 3).map(row => row[joint]))));
  const targets = filtered.map((frame, index) => frame.map((value, joint) => {
    const before = filtered[Math.max(0, index - 1)][joint];
    const after = filtered[Math.min(filtered.length - 1, index + 1)][joint];
    return (before + 2 * value + after) / 4;
  }));
  for (let i = 1; i < targets.length; i++) {
    targets[i] = targets[i].map((v, j) => targets[i - 1][j] + clamp(v - targets[i - 1][j], -.065, .065));
  }
  const delta = (frame, index, limit) => clamp((frame[index] - center[index]) * BODY_SCALE, -limit, limit);
  return targets.map(frame => {
    const hipY = .93 + delta(frame, 0, .19);
    const hipX = -delta(frame, 1, .20) * .55;
    const bend = Math.max(0, .93 - hipY);
    const support = Math.min(frame[8], frame[9]);
    // Keep the feet on their respective sides. Preserve lift and gradual weight transfer.
    const foot = (side, xIndex, liftIndex) => [side * .19 + delta(frame, xIndex, .10),
      .05 + clamp((frame[liftIndex] - support) * BODY_SCALE - .025, 0, .14), 0];
    return [[hipX - .20, hipY + .45, -.04 * bend], [hipX + .20, hipY + .45, -.04 * bend],
      [hipX - .10, hipY, -.15 * bend], [hipX + .10, hipY, -.15 * bend],
      [Math.min(-.045, -.14 + hipX * .45 + delta(frame, 2, .09)), .49 + .30 * (hipY - .93) + delta(frame, 4, .08), -.05 - bend * .65],
      [Math.max(.045, .14 + hipX * .45 + delta(frame, 3, .09)), .49 + .30 * (hipY - .93) + delta(frame, 5, .08), -.05 - bend * .65],
      foot(-1, 6, 8), foot(1, 7, 9)];
  });
}

// Retarget the cleaned stance and arm tracks; only the Indian dance turns.
function pose(now, playerX, elevation, playerZ) {
  advance(now);
  if (!active) return null;

  const { frames, stance, beats: length, turns } = active;
  const frame = elapsedBeats / length * (frames.length - 1);
  const first = frames[Math.floor(frame)];
  const next = frames[Math.ceil(frame)];
  const weight = frame % 1;
  const positions = first.map((point, joint) =>
    point.map((value, axis) => value + (next[joint][axis] - value) * weight));
  const yaw = turns ? turnAngle(frames, frame) : 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const a = stance[Math.floor(frame)], b = stance[Math.ceil(frame)];
  const [left, right, ...legs] = a.map((point, joint) => {
    const [x, y, z] = point.map((value, axis) => value + (b[joint][axis] - value) * weight);
    return [playerX + x * cos + z * sin, elevation + y, playerZ - x * sin + z * cos];
  });
  const arm = (joint, shoulder, base) => [
    base[0] - (positions[joint][0] - positions[shoulder][0]) * BODY_SCALE,
    base[1] - (positions[joint][1] - positions[shoulder][1]) * BODY_SCALE,
    base[2] + DEPTH[joint] * cos,
  ];
  return { points: [left, right, arm(2, 0, left), arm(3, 1, right), arm(4, 0, left), arm(5, 1, right), ...legs],
    hip: midpoint(legs[0], legs[1]), chest: midpoint(left, right), yaw };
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
window.addEventListener('mygo:swing', event => acceptTap(event.detail));
window.addEventListener('langchange', updateActions);
window.mygoWotagei = { pose };
updateActions();
