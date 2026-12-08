const MIN_INTERVAL = 60_000 / 300;
const MAX_INTERVAL = 60_000 / 45;
const TEMPO_HISTORY = 7;
const HINT_KEY = 'mygo.wotagei.bpm-hint-seen';
const BODY_SCALE = .59;
const DEPTH = [0, 0, -.08, -.115, -.16, -.215, .025, .025, -.075, -.075, 0, 0];
const PAD_INSET = 14;

const toggle = document.querySelector('#wotageiToggle');
const actions = document.querySelector('#wotageiActions');
const hint = document.querySelector('#wotageiBpmHint');
const tempo = document.querySelector('#wotageiTempo');
const beats = document.querySelector('#wotageiBeats');
const status = document.querySelector('#wotageiStatus');
const customToggle = document.querySelector('#wotageiCustomToggle');
const customPads = document.querySelector('#wotageiCustomPads');
const padL = document.querySelector('#wotageiPadL');
const padR = document.querySelector('#wotageiPadR');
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
let customMode = false;
let elapsedBeats = 0;
let lastUpdate = 0;
let lastFreeUpdate = 0;
let lastTap;
const stageTempo = window.mygoStageTempo;
let bpm = stageTempo.read();
let tempoEntered = false;
let hintSeen = false;
try { hintSeen = localStorage.getItem(HINT_KEY) === '1'; } catch {}
const intervals = [];
const bodyState = {
  stance: 0,
  leanX: 0,
  leanVelX: 0,
  riseY: 0,
  riseVelY: 0,
  shTilt: 0,
  yaw: 0,
  camScale: 1,
};
const leftHand = createHand(-1, padL);
const rightHand = createHand(1, padR);

function japanese() {
  return document.documentElement.lang === 'ja';
}

function customOpen() {
  return !actions.hidden && customMode;
}

function name(id) {
  return names[id]?.[japanese() ? 1 : 0] ?? poses[id].label;
}

function setStatus(message) {
  if (status.value !== message) status.value = message;
}

function createHand(side, pad) {
  const dot = pad?.querySelector('.wotagei-pad-dot');
  const label = pad?.querySelector('.wotagei-pad-label');
  const hand = {
    side,
    pad,
    dot,
    label,
    pointerId: null,
    pressed: false,
    rawU: 0,
    rawV: 0,
    u: 0,
    v: 0,
    velU: 0,
    velV: 0,
    w: 0,
    rx: side * .02,
    ry: .02,
    rz: -.28,
    px: side * .82,
    py: -.92,
    pz: .12,
    release: undefined,
  };
  if (!pad) return hand;

  const updateFromEvent = event => {
    const rect = pad.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const insetX = Math.min(PAD_INSET, rect.width * .2);
    const insetY = Math.min(PAD_INSET, rect.height * .2);
    const spanX = Math.max(1, rect.width - insetX * 2);
    const spanY = Math.max(1, rect.height - insetY * 2);
    const nx = Math.max(0, Math.min(1, (event.clientX - rect.left - insetX) / spanX));
    const ny = Math.max(0, Math.min(1, (event.clientY - rect.top - insetY) / spanY));
    hand.rawU = nx * 2 - 1;
    hand.rawV = 1 - ny * 2;
    if (dot) {
      const px = Math.max(14, Math.min(rect.width - 14, event.clientX - rect.left));
      const py = Math.max(14, Math.min(rect.height - 14, event.clientY - rect.top));
      dot.style.left = px + 'px';
      dot.style.top = py + 'px';
    }
  };

  const release = pointerId => {
    if (hand.pointerId === null) return;
    if (pointerId !== undefined && pointerId !== hand.pointerId) return;
    const id = hand.pointerId;
    hand.pointerId = null;
    hand.pressed = false;
    pad.classList.remove('active');
    try {
      if (pad.hasPointerCapture(id)) pad.releasePointerCapture(id);
    } catch {}
  };

  hand.release = () => release();

  pad.addEventListener('pointerdown', event => {
    if (!customOpen()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (hand.pointerId !== null && hand.pointerId !== event.pointerId) return;
    event.preventDefault();
    hand.pointerId = event.pointerId;
    hand.pressed = true;
    pad.classList.add('active');
    try { pad.setPointerCapture(event.pointerId); } catch {}
    updateFromEvent(event);
  });

  pad.addEventListener('pointermove', event => {
    if (event.pointerId !== hand.pointerId) return;
    event.preventDefault();
    updateFromEvent(event);
  });

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    pad.addEventListener(type, event => release(event.pointerId));
  }
  pad.addEventListener('contextmenu', event => event.preventDefault());
  return hand;
}

function releaseAllHands() {
  leftHand.release?.();
  rightHand.release?.();
}

function setCustomMode(next) {
  const enabled = Boolean(next) && !actions.hidden;
  customMode = enabled;
  if (!enabled) releaseAllHands();
  updateActions();
}

function updateActions() {
  const ja = japanese();
  const open = customOpen();
  for (const button of actions.querySelectorAll('[data-technique]')) {
    const id = button.dataset.technique;
    button.textContent = name(id);
    button.setAttribute('aria-pressed', String(active?.id === id));
    button.classList.toggle('queued', queued === id);
  }
  toggle.textContent = ja ? 'ヲタ芸' : '地下艺';
  actions.setAttribute('aria-label', toggle.textContent);
  if (customToggle) {
    customToggle.textContent = ja ? '自由操作' : '自定义';
    customToggle.setAttribute('aria-pressed', String(open));
  }
  document.body.classList.toggle('wotagei-custom', open);
  if (customPads) {
    customPads.hidden = !open;
    customPads.classList.toggle('waiting', Boolean(active || requested));
    customPads.setAttribute('aria-label', ja ? 'ヲタ芸自由操作エリア' : '自定义地下艺操控区');
  }
  if (leftHand.label) leftHand.label.textContent = '左手';
  if (rightHand.label) rightHand.label.textContent = '右手';
  const hintText = ja ? '振り・指差し・ジャンプを拍に合わせて3回入力すると BPM を測れます。' : '跟着节拍挥棒、指推或按 JUMP，至少三拍就能测出 BPM。';
  if (hint.textContent !== hintText) hint.textContent = hintText;
  tempo.title = ja ? '振り・指差し・ジャンプで BPM 測定／押すとリセット' : '挥棒、指推或跳跃测 BPM，点此清空打拍记录';
  tempo.textContent = bpm + ' BPM';
  beats.value = active ? active.beats + ' 拍' : '— 拍';
  if (loadFailed) setStatus(ja ? '読込失敗・開き直して再試行' : '动作加载失败，重新打开可重试');
  else if (requested) setStatus(ja ? '読み込み中' : '加载中');
  else if (queued) setStatus((ja ? '次 ' : '接 ') + name(queued));
  else if (active) setStatus((ja ? '再生中 ' : '正在打 ') + name(active.id));
  else setStatus('');
}

function start(id) {
  active = { id, ...poses[id] };
  if (!tempoEntered && !hintSeen) {
    hintSeen = true;
    try { localStorage.setItem(HINT_KEY, '1'); } catch {}
    hint.hidden = false;
    setTimeout(() => { hint.hidden = true; }, 6500);
  }
}

function advance(now) {
  if (!active || now <= lastUpdate) return;
  elapsedBeats += (now - lastUpdate) * bpm / 60_000;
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
    const response = await fetch(new URL('./wotagei-public-poses.json', import.meta.url));
    if (!response.ok) throw new Error('HTTP ' + response.status);
    poses = (await response.json()).techniques;
    for (const [id, motion] of Object.entries(poses)) {
      motion.turns = id === 'extra-印度舞';
      motion.frames = cleanTracking(motion.frames, motion.turns);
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
      stageTempo.setFromBeat(60_000 / period);
    }
  }
  updateActions();
}

function midpoint(a, b) {
  return a.map((value, axis) => (value + b[axis]) * .5);
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const bilateral = [[0,1], [6,7], [2,3], [4,5], [8,9], [10,11]];

// Use both neighbors to identify isolated association errors and point spikes.
// When the two sides are genuinely crossing, the matched neighbors disagree,
// so their geometry cannot justify relabeling the current frame.
function cleanTracking(frames, turns = false) {
  const clean = frames.map(frame => [...frame]);
  const protectedFrames = frames.map((_, i) => turns && [i - 1, i, i + 1].some(index =>
    index >= 0 && index < frames.length && turnAngle(frames, index) > .35));
  for (let i = 1; i < frames.length - 1; i++) {
    if (protectedFrames[i]) continue;
    const before = frames[i - 1], current = frames[i], after = frames[i + 1];
    for (const [left, right] of bilateral) {
      if (distance(before[left], after[left]) > .26 || distance(before[right], after[right]) > .26) continue;
      const direct = distance(current[left], midpoint(before[left], after[left])) +
        distance(current[right], midpoint(before[right], after[right]));
      const swapped = distance(current[right], midpoint(before[left], after[left])) +
        distance(current[left], midpoint(before[right], after[right]));
      if (direct > .48 && swapped < .24 && swapped < direct * .48) {
        clean[i][left] = current[right];
        clean[i][right] = current[left];
      }
    }
  }
  return clean.map((frame, i) => {
    if (i === 0 || i === clean.length - 1 || protectedFrames[i]) return frame;
    const before = clean[i - 1], after = clean[i + 1];
    return frame.map((point, joint) => {
      const adjacent = distance(before[joint], after[joint]);
      const expected = midpoint(before[joint], after[joint]);
      const gap = distance(point, expected);
      const threshold = joint < 6 ? .50 : .34;
      const other = joint ^ 1;
      const coherent = distance(frame[other], midpoint(before[other], after[other])) < threshold;
      return coherent && adjacent < .24 && gap > threshold && gap > adjacent * 2.5 ? expected : point;
    });
  });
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

function resetFreeState(now) {
  leftHand.w = 0;
  leftHand.velU = 0;
  leftHand.velV = 0;
  rightHand.w = 0;
  rightHand.velU = 0;
  rightHand.velV = 0;
  bodyState.stance = 0;
  bodyState.leanX = 0;
  bodyState.leanVelX = 0;
  bodyState.riseY = 0;
  bodyState.riseVelY = 0;
  bodyState.shTilt = 0;
  bodyState.yaw = 0;
  lastFreeUpdate = now;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function stepFreeHand(hand, allowControl, dt) {
  const engaged = allowControl && hand.pressed;
  if (engaged) {
    if (hand.w < .02) {
      hand.u = hand.rawU;
      hand.v = hand.rawV;
      hand.velU = 0;
      hand.velV = 0;
    } else {
      const prevU = hand.u;
      const prevV = hand.v;
      const follow = 1 - Math.exp(-32 * dt);
      hand.u += (hand.rawU - hand.u) * follow;
      hand.v += (hand.rawV - hand.v) * follow;
      const invDt = 1 / Math.max(.004, dt);
      const instVelU = clamp((hand.u - prevU) * invDt, -14, 14);
      const instVelV = clamp((hand.v - prevV) * invDt, -14, 14);
      const velFollow = 1 - Math.exp(-22 * dt);
      hand.velU += (instVelU - hand.velU) * velFollow;
      hand.velV += (instVelV - hand.velV) * velFollow;
    }
    hand.w += (1 - hand.w) * (1 - Math.exp(-18 * dt));
    if (hand.w > .999) hand.w = 1;
  } else {
    const velDecay = 1 - Math.exp(-14 * dt);
    hand.velU += (0 - hand.velU) * velDecay;
    hand.velV += (0 - hand.velV) * velDecay;
    if (hand.w > 0) {
      hand.w += (0 - hand.w) * (1 - Math.exp(-10.5 * dt));
      if (hand.w < .002) hand.w = 0;
    }
  }
  if (hand.w <= 0) return;

  const { side, u, v } = hand;
  const rx = side * .02 + .66 * u;
  const ry = .04 + .62 * v;
  const planar = Math.min(1, Math.hypot(rx, ry) / .66);
  const cross = clamp((-side * rx) / .48, 0, 1);
  const high = clamp(ry / .64, 0, 1);
  hand.rx = rx;
  hand.ry = ry;
  hand.rz = -(.16 + .16 * (1 - planar * .78) + .09 * cross + (side > 0 ? .055 : 0));
  hand.px = side * (.82 - .52 * cross);
  hand.py = -.92 + .36 * high;
  hand.pz = .12 - .32 * high - .78 * cross;
}

function freePose(now, beatPhase = 0, isFpp = false) {
  const dt = lastFreeUpdate > 0 && now > lastFreeUpdate
    ? Math.min(.05, (now - lastFreeUpdate) / 1000)
    : 1 / 60;
  lastFreeUpdate = now;
  const allowControl = customOpen() && !active && !requested;
  stepFreeHand(leftHand, allowControl, dt);
  stepFreeHand(rightHand, allowControl, dt);

  const act = Math.max(leftHand.w, rightHand.w);
  const settled = act <= 0
    && bodyState.stance < .002
    && Math.abs(bodyState.leanX) < .001
    && Math.abs(bodyState.leanVelX) < .005
    && Math.abs(bodyState.riseY) < .001
    && Math.abs(bodyState.riseVelY) < .005
    && Math.abs(bodyState.shTilt) < .001
    && Math.abs(bodyState.yaw) < .001;
  if (settled) {
    resetFreeState(now);
    return null;
  }

  const targetCamScale = isFpp ? .22 : 1;
  bodyState.camScale += (targetCamScale - bodyState.camScale) * (1 - Math.exp(-10 * dt));
  const cam = bodyState.camScale;

  const stanceRate = act > bodyState.stance ? 11.5 : 8.5;
  bodyState.stance += (act - bodyState.stance) * (1 - Math.exp(-stanceRate * dt));
  const sEff = bodyState.stance * cam;

  const sumW = leftHand.w + rightHand.w;
  const avgU = sumW > .01 ? (leftHand.u * leftHand.w + rightHand.u * rightHand.w) / sumW : 0;
  const avgV = sumW > .01 ? (leftHand.v * leftHand.w + rightHand.v * rightHand.w) / sumW : 0;
  const avgVelU = sumW > .01 ? (leftHand.velU * leftHand.w + rightHand.velU * rightHand.w) / sumW : 0;
  const avgVelV = sumW > .01 ? (leftHand.velV * leftHand.w + rightHand.velV * rightHand.w) / sumW : 0;

  const targetLeanX = clamp((avgU * .31 + avgVelU * .024) * act, -.38, .38) * cam;
  bodyState.leanVelX += (240 * (targetLeanX - bodyState.leanX) - 22.3 * bodyState.leanVelX) * dt;
  bodyState.leanX = clamp(bodyState.leanX + bodyState.leanVelX * dt, -.42, .42);

  const rawPitchY = avgV >= 0 ? avgV * .11 : avgV * .16;
  const targetRiseY = clamp((rawPitchY + avgVelV * .014) * act, -.20, .15) * cam;
  bodyState.riseVelY += (210 * (targetRiseY - bodyState.riseY) - 21 * bodyState.riseVelY) * dt;
  bodyState.riseY = clamp(bodyState.riseY + bodyState.riseVelY * dt, -.22, .17);

  const spineLean = bodyState.leanX * .66;
  const vDiff = rightHand.v * rightHand.w - leftHand.v * leftHand.w;
  const targetTilt = clamp(-spineLean * .36 + vDiff * .052 * act * cam, -.17, .17);
  bodyState.shTilt += (targetTilt - bodyState.shTilt) * (1 - Math.exp(-18 * dt));

  const crossL = leftHand.w * Math.max(0, leftHand.u);
  const crossR = rightHand.w * Math.max(0, -rightHand.u);
  const targetYaw = clamp(-bodyState.leanX * .58 + (crossR - crossL) * .15 * cam, -.30, .30);
  bodyState.yaw += (targetYaw - bodyState.yaw) * (1 - Math.exp(-16 * dt));

  const phase = ((beatPhase % 1) + 1) % 1;
  const bounce = -.044 * Math.pow(.5 - .5 * Math.cos(phase * Math.PI * 2), 1.35) * sEff;
  const pitchZ = bodyState.riseY < 0 ? bodyState.riseY * .42 : bodyState.riseY * .15;

  return {
    hipX: bodyState.leanX * .34,
    hipY: -.21 * sEff + bodyState.riseY * .38 + bounce,
    hipZ: .12 * sEff,
    chestX: bodyState.leanX,
    chestY: -.19 * sEff + bodyState.riseY + bounce * .92,
    chestZ: .11 * sEff + pitchZ,
    yaw: bodyState.yaw,
    shTilt: bodyState.shTilt,
    stanceW: .39 * sEff,
    hipW: .045 * sEff,
    footZ: .11 * sEff,
    kneeOut: .72 * sEff,
    kneeUp: .12 * sEff,
    footTurn: .28 * sEff,
    left: leftHand,
    right: rightHand,
  };
}

// Preserve each joint's projected trajectory. The lower ankle anchors the plane;
// only the Indian dance uses an estimated yaw to orient the stage rig.
function pose(now, playerX, elevation, playerZ) {
  advance(now);
  if (!active) return null;
  resetFreeState(now);
  const { frames, beats: length, turns } = active;
  const frame = elapsedBeats / length * (frames.length - 1);
  const first = frames[Math.floor(frame)], next = frames[Math.ceil(frame)];
  const weight = frame % 1;
  const points2d = first.map((point, joint) =>
    point.map((v, axis) => v + (next[joint][axis] - v) * weight));
  const yaw = turns ? turnAngle(frames, frame) : 0;
  const heel = Math.max(points2d[10][1], points2d[11][1]);
  const points = points2d.map(([x, y], joint) => [
    playerX - x * BODY_SCALE,
    elevation + .05 + (heel - y) * BODY_SCALE,
    playerZ + DEPTH[joint] * Math.cos(yaw) + (joint % 2 ? -.12 : .12) * Math.sin(yaw),
  ]);
  return {points, hip: midpoint(points[6], points[7]), chest: midpoint(points[0], points[1]), yaw};
}

actions.addEventListener('click', event => {
  const button = event.target.closest('[data-technique]');
  if (!button) return;
  selectTechnique(button.dataset.technique);
});
customToggle?.addEventListener('click', () => {
  setCustomMode(!customMode);
});
toggle.addEventListener('click', () => {
  actions.hidden = !actions.hidden;
  toggle.setAttribute('aria-expanded', String(!actions.hidden));
  if (actions.hidden) setCustomMode(false);
  else {
    updateActions();
    ensurePoses();
  }
});
tempo.addEventListener('click', () => {
  advance(performance.now());
  lastTap = undefined;
  intervals.length = 0;
  updateActions();
});
window.addEventListener('blur', releaseAllHands);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') releaseAllHands();
});
window.addEventListener('mygo:beat-action', event => acceptTap(event.detail));
window.addEventListener('mygo:stage-tempo', ({detail}) => {
  advance(detail.now);
  bpm = detail.value;
  tempoEntered = true;
  hint.hidden = true;
  if (detail.source !== 'beat') {
    lastTap = undefined;
    intervals.length = 0;
  }
  updateActions();
});
window.addEventListener('langchange', updateActions);
window.mygoWotagei = { pose, freePose };
updateActions();
ensurePoses();
