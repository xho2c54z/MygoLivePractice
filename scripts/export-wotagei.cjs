const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');

const band = 8;
const techniqueNames = {
  raisnake: '雷蛇',
  longmao: '龙茅',
  muramasa: '村正',
  romance: '罗曼斯',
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

function median(values) {
  values.sort((a, b) => a - b);
  return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2;
}

const training = readPayload('training');
const alignment = readPayload('alignment');
const techniques = {};
for (const [id, name] of Object.entries(techniqueNames)) {
  const rows = training[name];
  const paths = alignment[name]?.paths[band];
  if (!rows?.length || rows.length !== paths?.length || rows.some(({ frames }, i) => (
    frames.length !== 101 || paths[i].length !== 101 ||
    paths[i].some((step, j) => !Number.isInteger(step) || step < 0 || step > 200 || step < paths[i][j - 1])
  ))) throw new Error(`Invalid ±${band}% DTW data for ${name}`);

  const frames = paths[0].map((_, frame) => {
    const poses = rows.map((row, i) => sample(row.frames, paths[i][frame] / 2));
    const minVisible = Math.max(2, Math.ceil(poses.length / 3));
    return poses[0].map((_, joint) => {
      const seen = poses.map(pose => pose[joint]).filter(Boolean);
      return seen.length >= minVisible ? [0, 1].map(axis => Number(median(seen.map(point => point[axis])).toFixed(3))) : null;
    });
  });
  techniques[id] = { samples: rows.length, frames };
}

writeFileSync(resolve(__dirname, '../assets/wotagei-poses.json'), JSON.stringify({ band, techniques }) + '\n');
console.log(Object.fromEntries(Object.entries(techniques).map(([id, item]) => [id, item.samples])));
