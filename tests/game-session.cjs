'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const Matter = require('../vendor/matter.min.js');

const source = fs.readFileSync(path.join(__dirname, '../game.js'), 'utf8');
const boot = compileFunction(source, [
  'Matter', 'window', 'document', 'Image', 'Math', 'performance',
  'requestAnimationFrame', 'localStorage', 'setTimeout', 'clearTimeout',
]);
const step = 1000 / 60;
const original = {
  width: 600, height: 840, dangerY: 198, extraLift: 0,
  radii: [0, 32, 42, 54, 67, 81, 97, 115, 135, 157, 181],
};
const noop = () => {};

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function element() {
  const listeners = new Map();
  return {
    classList: { add: noop, remove: noop, toggle: noop },
    setAttribute: noop,
    addEventListener: (name, handler) => listeners.set(name, handler),
    fire: (name, data = {}) => listeners.get(name)({ preventDefault: noop, ...data }),
  };
}

async function session(label, seed, dropQueue = '', options = {}) {
  // Use the real page initialization, inputs, animation loop and vendored solver.
  // Only the browser surfaces and wall clock are replaced.
  const { tuning, draw, totals } = options;
  const width = tuning?.width ?? 600;
  const height = tuning?.height ?? 840;
  const canvas = element();
  const ctx = {};
  for (const name of ['save', 'restore', 'setTransform', 'clearRect', 'fillRect', 'strokeRect',
    'beginPath', 'moveTo', 'lineTo', 'stroke', 'fill', 'arc', 'clip', 'rotate', 'translate',
    'drawImage', 'setLineDash', 'fillText', 'strokeText']) ctx[name] = noop;
  const gradient = { addColorStop: noop };
  ctx.createLinearGradient = ctx.createRadialGradient = () => gradient;
  canvas.getContext = () => ctx;
  canvas.getBoundingClientRect = () => ({ left: 0, width });
  canvas.clientWidth = width;
  canvas.clientHeight = height;
  const elements = new Map([['#game', canvas]]);
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const win = Object.assign(element(), { location: { search: '?debug=1' } });
  win.__suikaTuning = tuning;
  const math = Object.create(Math);
  math.random = randomFrom(seed);
  let now = 0, frame, engine;
  const Engine = { ...Matter.Engine, create(opts) { return engine = Matter.Engine.create(opts); } };
  class Image { set src(file) { this.file = file; this.onload(); } }
  boot({ ...Matter, Engine }, win, { querySelector: get }, Image, math, { now: () => now },
    (cb) => { frame = cb; }, { getItem: () => null, setItem: noop }, noop, noop);
  await new Promise(setImmediate);
  const debug = win.__suikaDebug;
  assert.ok(debug, 'game initialization');
  // Replay the captured level queue only while start/drop inputs draw a new level.
  // A rejected input consumes no random draw and keeps the same ball available.
  let drawn = 0;
  const random = math.random;
  function input(action) {
    math.random = () => {
      if (drawn < dropQueue.length) return (Number(dropQueue[drawn++]) - 0.5) / 5;
      return draw ? draw() : random();
    };
    try {
      action();
    } finally {
      math.random = random;
    }
  }
  function start(button = '#startBtn') {
    input(() => get(button).fire('click'));
  }
  start();

  // Registered after the game's own afterUpdate handler: inspect every completed
  // physics step, including intermediate steps in a long frame and the winning step.
  let ticks = 0;
  if (totals) Matter.Events.on(engine, 'afterUpdate', () => {
    ticks++;
    totals.steps++;
    for (const b of engine.world.bodies) {
      if (b.isStatic) continue;
      const { x, y } = b.position;
      const r = b.circleRadius;
      const penetration = Math.max(r - x, x + r - width, y + r - height, 0);
      if (!Number.isFinite(x + y + b.angle + b.velocity.x + b.velocity.y + b.angularVelocity)
          || penetration > 1) {
        assert.fail(`${label}, seed ${seed}, step ${ticks}, level ${b.plugin.level}, (${x}, ${y}), penetration ${penetration}`);
      }
      totals.maxPenetration = Math.max(totals.maxPenetration, penetration);
    }
  });
  return {
    debug, get, ctx, win, engine, start,
    get now() { return now; },
    advance(dt = step) { now += dt; frame(now); },
    spawn(level, x, y) {
      debug.spawn(level, x, y);
      return engine.world.bodies.at(-1);
    },
    drop(x, pointerType = 'mouse') {
      const event = { clientX: x, pointerType, pointerId: 1 };
      canvas.fire('pointerdown', event);
      input(() => canvas.fire('pointerup', event));
    },
  };
}

module.exports = { session, randomFrom, step, original };
