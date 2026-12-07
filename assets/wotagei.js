const DEFAULT_BPM = 160;
const DEFAULT_BEATS = 32;
const MIN_INTERVAL = 60_000 / 300;
const MAX_INTERVAL = 60_000 / 45;
const TEMPO_HISTORY = 7;

const panel = document.querySelector('#wotageiPanel');
const toggle = document.querySelector('#wotageiToggle');
const technique = document.querySelector('#wotageiTechnique');
const beats = document.querySelector('#wotageiBeats');
const tempo = document.querySelector('#wotageiTempo');
const preview = document.querySelector('#wotageiPreview');
const sync = document.querySelector('#wotageiSync');
const reset = document.querySelector('#wotageiReset');
const status = document.querySelector('#wotageiStatus');
const canvas = document.querySelector('#wotageiCanvas');
const ctx = canvas.getContext('2d');

const strings = {
  title: ['地下艺', 'ヲタ芸'],
  hint: ['用 R / U、屏幕挥棒键或手柄，每拍挥一次。', 'R / U、画面の振りボタン、またはゲームパッドで1拍ずつ振ります。'],
  technique: ['动作', '技'],
  cycle: ['每轮拍数', '1ループの拍数'],
  preview: ['预览', 'プレビュー'],
  pause: ['暂停', '一時停止'],
  sync: ['下一拍开始', '次の拍から再生'],
  cancel: ['取消等待', '待機を解除'],
  reset: ['清空打拍', 'テンポをリセット'],
  waiting: ['在下一次挥棒时起拍', '次の振りで再生を開始'],
  measuring: ['挥棒至少三次测 BPM', '3回以上振って BPM を測定'],
  ready: ['已测 BPM，可从下一次挥棒起拍', 'BPM 測定済み。次の振りから再生できます'],
  playing: ['跟随挥棒 BPM', '振りの BPM に追従中'],
  defaultTempo: ['以 160 BPM 预览', '160 BPM でプレビュー中'],
  loading: ['正在读取骨架', '骨格データを読み込み中'],
  failed: ['骨架读取失败，重新打开面板可重试', '読み込みに失敗しました。パネルを開き直すと再試行できます'],
  reference: ['±8% DTW 对齐 · {n} 段中位骨架', '±8% DTW 整列 · {n} サンプルの中央値'],
  raisnake: ['雷蛇', '雷蛇'],
  longmao: ['龙茅', '龍茅'],
  muramasa: ['村正', '村正'],
  romance: ['罗曼斯', 'ロマンス'],
};

const bones = [[0, 1], [0, 2], [2, 4], [1, 3], [3, 5], [0, 6], [1, 7],
  [6, 7], [6, 8], [8, 10], [7, 9], [9, 11]];
const labels = document.querySelectorAll('[data-wotagei-text]');
const reference = document.querySelector('#wotageiReference');
let poses;
let state = 'loading';
let lastTap;
let bpm;
let intervals = [];
let playing = false;
let armed = false;
let phase = 0;
let previousTime;
let animation;
let cycleLength = DEFAULT_BEATS;

beats.value = DEFAULT_BEATS;

function tr(key) {
  return strings[key][document.documentElement.lang === 'ja' ? 1 : 0];
}

function updateLabels() {
  for (const label of labels) label.textContent = tr(label.dataset.wotageiText);
  for (const option of technique.options) option.textContent = tr(option.value);
  const measured = bpm !== undefined;
  tempo.value = measured ? bpm.toFixed(1) : '–';
  preview.textContent = tr(playing ? 'pause' : 'preview');
  sync.textContent = tr(armed ? 'cancel' : 'sync');
  preview.disabled = !poses;
  sync.disabled = !poses || !measured;
  status.textContent = tr(poses ? (
    armed ? 'waiting' : playing ? (measured ? 'playing' : 'defaultTempo') : measured ? 'ready' : 'measuring'
  ) : state);
  reference.textContent = poses ? tr('reference').replace('{n}', poses[technique.value].samples) : '';
}

function draw() {
  if (!poses) return;
  const { frames } = poses[technique.value];
  const frame = phase * (frames.length - 1);
  const first = frames[Math.floor(frame)];
  const next = frames[Math.ceil(frame)];
  const weight = frame % 1;
  const points = first.map((point, joint) => {
    const end = next[joint];
    if (!point || !end) return null;
    const [x, y] = point.map((axis, i) => axis + (end[i] - axis) * weight);
    return [canvas.width / 2 + x * 51, 117 + y * 51];
  });
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (const [a, b] of bones) {
    if (!points[a] || !points[b]) continue;
    ctx.strokeStyle = b === 2 || b === 4 ? '#80ddff' : b === 3 || b === 5 ? '#ff9ab0' : '#b8bfd6';
    ctx.beginPath();
    ctx.moveTo(...points[a]);
    ctx.lineTo(...points[b]);
    ctx.stroke();
  }
  for (const point of points) {
    if (!point) continue;
    ctx.fillStyle = '#f4f4ff';
    ctx.beginPath();
    ctx.arc(...point, 2.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.fillStyle = '#453b5d';
  ctx.fillRect(0, canvas.height - 3, canvas.width, 3);
  ctx.fillStyle = '#ff9ab0';
  ctx.fillRect(0, canvas.height - 3, canvas.width * phase, 3);
}

function advance(now) {
  if (!playing || now < previousTime) return;
  phase = (phase + (now - previousTime) * (bpm ?? DEFAULT_BPM) / (60_000 * cycleLength)) % 1;
  previousTime = now;
}

function tick(now) {
  advance(now);
  draw();
  animation = requestAnimationFrame(tick);
}

function play(now) {
  cancelAnimationFrame(animation);
  playing = true;
  previousTime = now;
  animation = requestAnimationFrame(tick);
}

function pause() {
  playing = false;
  cancelAnimationFrame(animation);
}

function acceptTap(now) {
  if (panel.hidden) return;
  const interval = now - (lastTap ?? -Infinity);
  if (interval < MIN_INTERVAL) return;

  advance(now);
  lastTap = now;
  if (interval > MAX_INTERVAL) {
    intervals = [];
  } else {
    intervals.push(interval);
    if (intervals.length > TEMPO_HISTORY) intervals.shift();
    if (intervals.length >= 2) {
      const sorted = [...intervals].sort((a, b) => a - b);
      const period = (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
      bpm = 60_000 / period;
    }
  }

  if (armed) {
    armed = false;
    phase = 0;
    draw();
    play(now);
  }
  updateLabels();
}

async function loadPoses() {
  state = 'loading';
  updateLabels();
  try {
    const response = await fetch(new URL('./wotagei-poses.json', import.meta.url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    poses = data.techniques;
    draw();
  } catch (error) {
    poses = undefined;
    state = 'failed';
    console.error('Wotagei skeletons:', error);
  }
  updateLabels();
}

let loading;
toggle.addEventListener('click', () => {
  panel.hidden = !panel.hidden;
  toggle.setAttribute('aria-expanded', String(!panel.hidden));
  if (panel.hidden) {
    armed = false;
    pause();
  } else if (!poses && !loading) {
    loading = loadPoses().finally(() => { loading = undefined; });
  }
  updateLabels();
});
preview.addEventListener('click', () => {
  armed = false;
  if (playing) pause();
  else play(performance.now());
  updateLabels();
});
sync.addEventListener('click', () => {
  armed = !armed;
  if (armed) pause();
  updateLabels();
});
reset.addEventListener('click', () => {
  armed = false;
  advance(performance.now());
  intervals = [];
  bpm = undefined;
  lastTap = undefined;
  updateLabels();
});
technique.addEventListener('change', () => {
  phase = 0;
  previousTime = performance.now();
  draw();
  updateLabels();
});
beats.addEventListener('change', () => {
  advance(performance.now());
  cycleLength = beats.value === '' ? DEFAULT_BEATS : Math.round(Math.max(1, Math.min(128, beats.valueAsNumber)));
  beats.value = cycleLength;
});
window.addEventListener('mygo:swing', event => acceptTap(event.detail));
window.addEventListener('langchange', updateLabels);

const toolbar = document.querySelector('#bar');
const controls = document.querySelector('#pad');
function fitPanel() {
  panel.style.setProperty('--wotagei-top', `${Math.ceil(toolbar.getBoundingClientRect().bottom) + 8}px`);
  panel.style.setProperty('--wotagei-bottom', `${Math.ceil(controls.getBoundingClientRect().height) + 8}px`);
}
const layout = new ResizeObserver(fitPanel);
layout.observe(toolbar);
layout.observe(controls);
fitPanel();
updateLabels();
