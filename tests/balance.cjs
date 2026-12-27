// First games: node tests/balance.cjs 600 71001 original current
// Five games per visit: node tests/balance.cjs 80 93001 current --series
'use strict';
const assert = require('node:assert/strict');
const { availableParallelism } = require('node:os');
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
const { session, randomFrom, step, original } = require('./game-session.cjs');

function upper(dangerY, r6, r7, r8, r9) {
  const radii = original.radii.slice();
  radii.splice(6, 4, r6, r7, r8, r9);
  return { ...original, dangerY, radii };
}

const variants = {
  original, current: {},
  line: { ...original, dangerY: 183 },
  wide: { ...original, width: 624 },
  smaller: { ...original, radii: original.radii.map(r => Math.round(r * 0.96)) },
  gentle: upper(188, 94, 106, 118, 130),
  largeC: upper(185, 94, 104, 114, 124),
  taper: upper(186, 93, 102, 111, 120),
  narrow: upper(198, 93, 101, 109, 117),
  testLimit: upper(186, 90, 96, 102, 108),
  spare: upper(186, 91, 99, 107, 115),
  flat: upper(186, 97, 104, 111, 118),
  tight: upper(198, 97, 103, 109, 115),
  slim: upper(192, 97, 102, 107, 112),
  step6: upper(192, 95, 101, 107, 113),
  step5: upper(198, 96, 101, 106, 111),
};
// Reproduce the size and line-height sweep relative to the last fixed-line version.
function staged(percent, start) {
  const radii = variants.flat.radii.map((r, i) => i === 10 ? r : Math.round(r * percent / 100));
  return { radii, dangerY: start, lateY: 186, extraLift: 0 };
}
variants.previous = staged(93, 333);
for (const lateY of [235, 245, 252, 255, 258, 264, 265]) {
  variants['relief' + lateY] = { ...variants.previous, lateY, extraLift: lateY - 186 };
}
for (const lateY of [210, 235, 260, 285]) {
  variants['line' + lateY] = { ...variants.previous, lateY };
}
const modes = ['random', 'match', 'plan'];

// Approximate the first contact of a vertical drop from the visible board.
// The bot cannot inspect the next random draw, velocities or future collisions.
function contact(balls, x, radius, floor) {
  let y = floor - radius;
  let hit;
  for (const b of balls) {
    const dx = b.position.x - x;
    const span = b.circleRadius + radius;
    if (Math.abs(dx) >= span) continue;
    const top = b.position.y - Math.sqrt(span * span - dx * dx);
    if (top < y) {
      y = top;
      hit = b;
    }
  }
  return { x, y, hit };
}

function chooseX(s, state, mode, pick, tuning) {
  const balls = s.engine.world.bodies.filter(b => !b.isStatic);
  const width = tuning.width ?? 600;
  const height = tuning.height ?? 840;
  const { currentLevel, nextLevel } = state;
  const radius = s.debug.radii[currentLevel];
  const left = radius + 8;
  const right = width - left;
  const randomX = left + pick() * (right - left);
  if (mode === 'random') return randomX;
  const sample = x => contact(balls, x, radius, height - 3);
  const options = [];
  for (const b of balls) {
    if (b.plugin.level === currentLevel) {
      const x = Math.min(right, Math.max(left, b.position.x));
      const target = sample(x);
      if (target.y >= 100 && target.hit === b) options.push(target);
    }
  }
  if (mode === 'match') {
    // Aim at an exposed partner when possible, otherwise drop anywhere.
    const target = options[Math.floor(pick() * options.length)];
    return target ? target.x : randomX;
  }

  // Also try oblique contacts, low gaps and the walls. Keep a path to the
  // preview's partner and prefer merges next to the next higher level.
  for (let i = 0; i <= 24; i++) {
    const target = sample(left + (right - left) * i / 24);
    if (target.y >= 100) options.push(target);
  }
  let best = -Infinity;
  let bestX = randomX;
  for (const { x, y, hit } of options) {
    const pair = hit?.plugin.level === currentLevel;
    let score = y + (pair ? 1100 : 0);
    if (pair) score += 250 - Math.abs(hit.position.x - x);
    for (const b of balls) {
      const dx = Math.abs(b.position.x - x);
      const dy = b.position.y - y;
      if (b.plugin.level === nextLevel && dy > 0 && dx < radius + b.circleRadius && !pair) {
        score -= 120;
      }
      if (b.plugin.level === currentLevel + Number(pair)) {
        const distance = Math.hypot(dx, dy) - radius - b.circleRadius;
        score += Math.max(0, 160 - distance);
      }
    }
    score += pick() * 8;
    if (score > best) {
      bestX = x;
      best = score;
    }
  }
  return bestX;
}

function play(s, mode, seed, tuning) {
  const pick = randomFrom(Math.imul(seed ^ 0x7a31b849, 0x85ebca6b));
  const deadline = s.now + 300000;
  let state = s.debug.state();
  const { early, late } = state.difficulty;
  let drops = 0;
  // 40 physics ticks between decisions, up to 5 minutes of simulated time.
  while (state.state === 'playing' && s.now < deadline) {
    const x = chooseX(s, state, mode, pick, tuning);
    const count = s.engine.world.bodies.length;
    s.drop(x);
    if (s.engine.world.bodies.length > count) drops++;
    for (let i = 0; i < 10; i++) s.advance(4 * step);
    state = s.debug.state();
  }
  return { peak: state.roundPeak, timeout: state.state === 'playing', drops, early, late };
}

async function run() {
  const args = process.argv.slice(2);
  const series = args.includes('--series') ? 5 : 1;
  const flags = new Set(['--series', '--paired', '--match', '--plan']);
  const [roundsArg = '100', seedArg = '1', ...names] = args.filter(arg => !flags.has(arg));
  const rounds = Number(roundsArg);
  const first = Number(seedArg);
  assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && Number.isSafeInteger(first));
  if (!names.length) names.push(...(series > 1 ? ['current'] : ['original', 'current']));
  const tasks = [];
  for (const name of names) {
    const stage = /^s(8[7-9]|9\d|100)_(2\d\d|3[0-5]\d)$/.exec(name);
    const tuning = stage ? staged(Number(stage[1]), Number(stage[2])) : variants[name];
    assert.ok(stage || Object.hasOwn(variants, name), 'unknown variant ' + name);
    for (const mode of modes) {
      if (args.includes('--match') && mode !== 'match') continue;
      if (args.includes('--plan') && mode !== 'plan') continue;
      if (mode === 'random' && args.includes('--paired')) continue;
      tasks.push({ name, mode, tuning });
    }
  }
  const threads = Math.min(10, Math.max(1, availableParallelism() - 2), rounds);
  const start = Date.now();
  const workers = Array.from({ length: threads }, (_, id) => new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { id, threads, rounds, first, tasks, series } });
    worker.once('error', reject);
    worker.once('message', resolve);
    worker.once('exit', code => { if (code) reject(new Error('Worker exit ' + code)); });
  }));
  const parts = await Promise.all(workers);
  const rows = tasks.map(({ name, mode }, index) => {
    const samples = parts.flatMap(part => part[index]);
    const results = samples.filter(r => !r.timeout);
    const completed = results.length;
    const sum = metric => results.reduce((total, item) => total + metric(item), 0);
    const nine = sum(r => r.peak >= 9);
    const red = sum(r => r.peak === 10);
    return { name, mode, rounds: samples.length, nine, red, timeout: samples.length - completed,
      withEarly: sum(r => r.early > 0), withLate: sum(r => r.late > 0 && r.peak >= 9),
      meanPeak: +(sum(r => r.peak) / completed).toFixed(3),
      meanDrops: +(sum(r => r.drops) / completed).toFixed(1) };
  });
  console.log(JSON.stringify({ first, series, seconds: (Date.now() - start) / 1000, rows }));
}

async function work() {
  const { id, threads, rounds, first, tasks, series } = workerData;
  const rows = [];
  for (const task of tasks) {
    const results = [];
    for (let i = id; i < rounds; i += threads) {
      let page, draw;
      for (let j = 0; j < series; j++) {
        // Each game starts a fresh stream, independent of the previous game's length.
        const seed = first + i * series + j;
        draw = randomFrom(Math.imul(seed, 0x9e3779b1));
        if (!page) {
          page = await session(task.mode, seed, '', { tuning: task.tuning, draw: () => draw() });
        } else {
          page.start(page.debug.state().winShown ? '#winAgainBtn' : '#againBtn');
        }
        const result = play(page, task.mode, seed, task.tuning);
        results.push(result);
        if (result.timeout) break;
      }
    }
    rows.push(results);
  }
  parentPort.postMessage(rows);
}

(isMainThread ? run() : work()).catch(error => { console.error(error); process.exitCode = 1; });
