const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');

const band = 8;
const examples = {
  raisnake: ['雷蛇', '雷蛇__18'],
  longmao: ['龙茅', '龙茅__6'],
  muramasa: ['村正', '村正__5'],
  romance: ['罗曼斯', '罗曼斯__3'],
};
const source = process.argv[2] ?? resolve(__dirname, '../../wotagei/out_play/training_pose_overlay.html');
const page = readFileSync(source, 'utf8');

function readPayload(name) {
  const tag = `<script id="${name}-data" type="application/json">`;
  const start = page.indexOf(tag);
  if (start === -1) throw new Error(`Missing ${name} data in ${source}`);
  return JSON.parse(page.slice(start + tag.length, page.indexOf('</script>', start)));
}

// Match the existing overlay's interpolation and visibility rules.
function sample(frames, phase) {
  const low = Math.floor(phase);
  const high = Math.ceil(phase);
  if (low === high) return frames[low];
  const weight = phase - low;
  return frames[low].map((point, joint) => {
    const next = frames[high][joint];
    return point && next ? point.map((value, axis) => value * (1 - weight) + next[axis] * weight) : null;
  });
}

function fillShortGaps(frames, key) {
  return frames.map((frame, i) => frame.map((point, j) => {
    if (point) return point;
    let before = i - 1;
    let after = i + 1;
    while (before >= 0 && !frames[before][j]) before--;
    while (after < frames.length && !frames[after][j]) after++;
    if (before < 0 || after >= frames.length || after - before > 3) {
      throw new Error(`Unusable gap in ${key}, frame ${i}, joint ${j}`);
    }
    const weight = (i - before) / (after - before);
    return frames[before][j].map((v, axis) => v + (frames[after][j][axis] - v) * weight);
  }));
}

const training = readPayload('training');
const alignment = readPayload('alignment');
const techniques = {};
for (const [id, [name, key]] of Object.entries(examples)) {
  const rows = training[name];
  const paths = alignment[name]?.paths[band];
  if (!rows?.length || rows.length !== paths?.length || rows.some(({ frames }, i) => (
    frames.length !== 101 || paths[i].length !== 101 ||
    paths[i].some((step, j) => !Number.isInteger(step) || step < 0 || step > 200 || step < paths[i][j - 1])
  ))) throw new Error(`Invalid ±${band}% DTW data for ${name}`);

  const index = rows.findIndex(row => row.key === key);
  if (index === -1) throw new Error(`Missing example ${key}`);
  const original = fillShortGaps(rows[index].frames, key);
  const frames = paths[index].map(step => sample(original, step / 2)
    .map(point => point.map(value => Number(value.toFixed(3)))));
  techniques[id] = { frames };
}

writeFileSync(resolve(__dirname, '../assets/wotagei-poses.json'), JSON.stringify({ band, techniques }) + '\n');
console.log(Object.fromEntries(Object.entries(examples).map(([id, [, key]]) => [id, key])));
