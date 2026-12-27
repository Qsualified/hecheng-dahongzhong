// Run with: node tests/physics-stress.cjs
'use strict';
const assert = require('node:assert/strict');
const Matter = require('../vendor/matter.min.js');
const { session: openSession, randomFrom, step, original } = require('./game-session.cjs');
const width = 600, height = 840;
const tuning = process.argv.includes('--original') ? original : {};
const baseLateLine = tuning === original ? original.dangerY : 264;
let radii;
const points = [0, 0, 10, 20, 30, 50, 80, 120, 170, 240, 360];
const totals = { rounds: 0, attempts: 0, drops: 0, merges: 0, gameOvers: 0, steps: 0, maxPenetration: 0 };

function session(label, seed, queue) {
  return openSession(label, seed, queue, { tuning, totals });
}

async function play(mode, seed, queue = '') {
  const s = await session(mode, seed, queue);
  const pick = randomFrom(seed * 33);
  const hz = [30, 60, 120][seed % 3];
  let next = 0, frame = 0, attempts = 0, drops = 0;
  while (s.now < 90000 && s.debug.state().state === 'playing') {
    if (s.now >= next) {
      if (queue && attempts >= queue.length) {
        for (let i = 0; i < 180; i++) s.advance();
        break;
      }
      let x;
      switch (mode) {
        case 'left': x = 0; break;
        case 'right': x = width; break;
        case 'alternating': x = attempts % 2 ? width : 0; break;
        case 'crowded': x = width / 2 + (pick() - 0.5) * 75; break;
        case 'random': x = pick() * width; break;
      }
      const count = s.engine.world.bodies.length;
      s.drop(x);
      if (s.engine.world.bodies.length > count) {
        if (queue) assert.equal(s.engine.world.bodies.at(-1).plugin.level, Number(queue[drops]));
        drops++;
      }
      next = s.now + 321;
      attempts++;
    }
    frame++;
    s.advance(seed % 4 === 0 && frame % 55 === 0 ? 90 : 1000 / hz);
  }
  const end = s.debug.state();
  assert.ok(drops >= 3, `${mode}/${seed}: too few successful drops`);
  if (!queue) {
    totals.rounds++;
    totals.attempts += attempts;
    totals.drops += drops;
    totals.merges += end.mergeCount; // Cleared balls no longer count as merges.
    totals.gameOvers += Number(end.state === 'over');
  }
}

async function floorMerges() {
  for (const dir of [1, -1]) {
    for (let lv = 1; lv <= 9; lv++) {
      for (let repeat = 0; repeat < 8; repeat++) {
        const s = await session('floor ' + dir, 1000 + lv * 10 + repeat);
        const r = radii[lv], x = dir === 1 ? r + 0.1 : width - r - 0.1;
        const dx = Math.min(2 * r + 1, width - 2 * r - 0.2);
        const dy = Math.sqrt(Math.max(0, (2 * r + 1) ** 2 - dx ** 2));
        const y = height - r - 0.1;
        s.spawn(lv, x, y);
        const b = s.spawn(lv, x + dx * dir, y - dy);
        Matter.Body.setVelocity(b, { x: -dir * (0.4 + repeat * 0.4), y: 0 });
        for (let i = 0; i < 180; i++) s.advance();
        const end = s.debug.state();
        assert.deepEqual(end.levels, [lv + 1]);
        assert.equal(end.score, points[lv + 1]);
        if (lv === 9) {
          assert.equal(end.state, 'paused');
          const before = s.debug.bodies();
          s.advance(90);
          assert.deepEqual(s.debug.bodies(), before);
          s.get('#continueBtn').fire('click');
          s.advance();
          assert.equal(s.debug.state().state, 'playing');
          assert.equal(s.debug.state().score, end.score);
        }
      }
    }
  }
}

async function inputAndMotion() {
  const s = await session('blocked input', 1);
  s.spawn(1, 300, 100);
  const next = s.get('#nextImg').src;
  let preview;
  s.ctx.drawImage = img => { preview ??= { file: img.file, alpha: s.ctx.globalAlpha }; };
  s.advance(1);
  assert.equal(preview.alpha, 0.35);
  const current = preview.file;
  s.drop(300);
  s.drop(300, 'touch');
  s.win.fire('keydown', { key: 'Enter' });
  assert.equal(s.debug.state().ballCount, 1);
  assert.equal(s.debug.state().pendingDrops, 0);
  assert.equal(s.get('#nextImg').src, next);
  s.drop(550, 'touch');
  assert.equal(s.debug.state().ballCount, 2);
  assert.equal(s.engine.world.bodies.at(-1).plugin.level, Number(current.match(/lv(\d+)/)[1]));
  s.drop(40);
  assert.equal(s.debug.state().ballCount, 2, 'successful drops start the cooldown');
  assert.equal(s.debug.state().pendingDrops, 1, 'rejected drops must not break a combo');
  s.advance(330);
  s.win.fire('keydown', { key: 'ArrowLeft' });
  s.drop(40);
  assert.equal(s.debug.state().ballCount, 3);

  const merge = await session('moving merge', 7);
  const a = merge.spawn(1, 250, 400);
  const b = merge.spawn(1, 250 + 2 * radii[1] - 2, 400);
  for (const ball of [a, b]) {
    Matter.Body.setVelocity(ball, { x: 3, y: 2 });
    Matter.Body.setAngularVelocity(ball, 0.04);
  }
  merge.advance();
  const result = merge.engine.world.bodies.at(-1);
  assert.equal(result.plugin.level, 2);
  assert.ok(Math.abs(result.velocity.x - (a.velocity.x + b.velocity.x) / 2) < 1e-9);
  assert.ok(Math.abs(result.velocity.y - (a.velocity.y + b.velocity.y) / 2) < 1e-9);
  assert.ok(Math.abs(result.angularVelocity - (a.angularVelocity + b.angularVelocity) / 2) < 1e-9);

  const anim = await session('interpolation', 1);
  const ball = anim.spawn(1, 300, 400);
  Matter.Body.setAngle(ball, 3.2);
  Matter.Body.setAngularVelocity(ball, 0.1);
  let y, angle;
  anim.ctx.translate = (x, value) => { y = value; };
  anim.ctx.rotate = value => { angle = value; };
  const poses = [];
  anim.ctx.drawImage = () => poses.push({ y, angle });
  anim.advance();
  anim.advance(step / 2);
  const halfway = poses.at(-1);
  assert.ok(Math.abs(halfway.y - (400 + ball.position.y) / 2) < 1e-8);
  assert.ok(Math.abs(halfway.angle - (3.2 + ball.angle) / 2) < 1e-8);
}

async function comboClears() {
  const s = await session('progressive clears', 12, '451');
  for (const x of [100, 300, 500]) s.debug.mergePair(1, x, 700);
  for (let i = 0; i < 305; i++) s.advance();
  assert.equal(s.debug.state().combo, 3, 'waiting to aim must not expire a combo');
  assert.equal(s.debug.state().score, 10 + 15 + 20);

  s.spawn(1, 80, 300);
  s.spawn(3, 480, 300);
  s.spawn(4, 300, 300);
  s.drop(300);
  for (let i = 0; i < 60; i++) s.advance();
  assert.equal(s.debug.state().combo, 4);
  assert.deepEqual(s.debug.state().levels, [2, 2, 2, 3, 5]);
  assert.equal(s.debug.state().score, 45 + 50 * 3);

  // Both pairs must merge before the fifth and sixth clears, including the new twos.
  s.debug.mergePair(1, 120, 150);
  s.debug.mergePair(1, 480, 150);
  s.spawn(1, 300, 150);
  s.advance(step + 0.01);
  assert.deepEqual(s.debug.state().levels, [5, 1], 'do not repeat the fourth clear');
  assert.equal(s.debug.state().combo, 6);
  assert.equal(s.debug.state().score, 195 + 40 + 50);
  s.debug.mergePair(2, 120, 150);
  s.advance(step + 0.01);
  assert.deepEqual(s.debug.state().levels, [5, 1, 3]);
  assert.equal(s.debug.state().score, 285 + 20 * 5);

  // Removing a sleeping support on four must let the ball above roll into five.
  const cascade = await session('clear support', 32);
  const floor = height - 3;
  const lower = cascade.spawn(1, 300, floor - radii[1]);
  const upper = cascade.spawn(2, 300, lower.position.y - radii[1] - radii[2] + 1);
  cascade.spawn(2, 300 - 2 * radii[2] + 4, floor - radii[2]);
  cascade.advance(step + 0.01);
  Matter.Sleeping.set(upper, true);
  Matter.Sleeping.set(lower, true);
  for (const x of [70, 190, 400, 540]) cascade.debug.mergePair(1, x, 170);
  cascade.advance(step + 0.01);
  assert.equal(cascade.debug.state().combo, 4);
  for (let i = 0; i < 60 && cascade.debug.state().combo < 5; i++) cascade.advance();
  assert.equal(cascade.debug.state().combo, 5);
  assert.deepEqual(cascade.debug.state().levels, [3]);
}

async function rapidDrops() {
  const s = await session('rapid drops', 7, '113');
  s.drop(120);
  for (let i = 0; i < 21; i++) s.advance();
  s.drop(120);
  assert.equal(s.debug.state().pendingDrops, 2);
  for (let i = 0; i < 90 && !s.debug.state().score; i++) s.advance();
  assert.equal(s.debug.state().combo, 1, 'wait for the pile to settle');
  assert.equal(s.debug.state().pendingDrops, 1);
  for (let i = 0; i < 180; i++) s.advance();
  assert.equal(s.debug.state().combo, 0, 'one merge cannot cover two drops');
  s.debug.mergePair(3, 420, 600);
  s.advance(step + 0.01);
  assert.equal(s.debug.state().score, 10 + 30);

  // A later throw in a separate lane must not postpone a settled miss.
  const miss = await session('unrelated drop', 12, '314');
  miss.debug.mergePair(1, 100, 700);
  miss.debug.mergePair(1, 300, 700);
  for (let i = 0; i < 120; i++) miss.advance();
  assert.equal(miss.debug.state().combo, 2);
  miss.drop(500);
  for (let i = 0; i < 55; i++) miss.advance();
  miss.drop(200);
  for (let i = 0; i < 50; i++) miss.advance();
  const [landed, falling] = miss.debug.bodies().slice(2);
  assert.ok(landed.y > 780 && landed.speed < 0.1 && falling.vy > 10);
  assert.equal(miss.debug.state().combo, 0, 'another falling ball cannot carry a missed combo');

  // The same two merges can reach collisionStart in either order. The third
  // throw, still in flight, must be the one left to settle in both cases.
  for (const [direct, indirect] of [[100, 335], [335, 100]]) {
    const pair = await session('simultaneous throws', 12, '1135');
    for (const x of [100, 220]) {
      pair.drop(x);
      pair.advance(330);
    }
    pair.drop(500);
    const [a, b] = pair.engine.world.bodies.filter(body => !body.isStatic);
    Matter.Body.setPosition(a, { x: direct - 25, y: 780 });
    Matter.Body.setPosition(b, { x: direct + 25, y: 780 });
    pair.debug.mergePair(1, indirect, 780);
    for (let i = 0; i < 41; i++) pair.advance();
    assert.equal(pair.debug.state().combo, 2);
    assert.equal(pair.debug.state().pendingDrops, 1);
    for (let i = 0; i < 120; i++) pair.advance();
    assert.equal(pair.debug.state().combo, 0);
  }
}

async function boxSkill() {
  for (let level = 1; level <= 10; level++) {
    // Space out real merges vertically so their results never hit the test pair.
    const s = await openSession('box vs ' + level, 4, '4513', {
      tuning: { ...tuning, height: 8500 }, totals,
    });
    const state = s.debug.state;
    const toggle = () => s.get('#boxSkill').fire('click');
    let y = 1000;
    function merge(pairLevel) {
      s.debug.mergePair(pairLevel, 300, y);
      s.advance(step + 0.01);
      y += 500;
    }
    merge(5);
    for (let i = 0; i < 10; i++) merge(8);
    merge(3);
    assert.equal(state().score, 9950);
    toggle();
    assert.equal(state().boxSkill, 'locked');
    // Trigger both an exact threshold hit and a jump across it.
    merge(level === 1 ? 1 : 2);
    const unlockedScore = state().score;
    assert.equal(unlockedScore, level === 1 ? 10000 : 10050);
    assert.equal(state().boxSkill, 'ready');
    toggle();
    assert.equal(state().boxSkill, 'selected');
    toggle();
    assert.equal(state().boxSkill, 'ready');

    s.drop(100);
    toggle();
    s.drop(400); // cooldown
    assert.equal(state().boxSkill, 'selected');
    for (let i = 0; i < 20; i++) s.advance();
    s.drop(100); // blocked by the previous drop
    assert.equal(state().boxSkill, 'selected');

    // Alternate creation order to exercise both sides of the Matter collision pair.
    const spawnTarget = () => Matter.Sleeping.set(s.spawn(level, 400, 360), true);
    const targetFirst = level % 2 === 1;
    if (targetFirst) spawnTarget();
    s.drop(400);
    const box = s.engine.world.bodies.at(-1);
    assert.equal(box.plugin.level, 0);
    assert.equal(box.circleRadius, s.debug.radii[3]);
    if (!targetFirst) spawnTarget();
    assert.equal(state().boxSkill, 'used');
    assert.deepEqual([state().currentLevel, state().nextLevel], [5, 1]);
    let hit;
    Matter.Events.on(s.engine, 'collisionStart', ({ pairs }) => {
      hit ??= pairs.find(p => p.bodyA === box || p.bodyB === box);
    });
    for (let i = 0; i < 40; i++) s.advance();
    assert.ok(hit && (targetFirst ? hit.bodyB : hit.bodyA) === box, 'missing expected box contact');
    if (level <= 5) {
      assert.equal(state().levels.at(-1), level + 1);
      assert.equal(state().combo, 14);
      assert.equal(state().score, unlockedScore + points[level + 1] * 5);
    } else {
      assert.ok(state().levels.includes(0));
      assert.equal(state().score, unlockedScore);
    }
    toggle();
    s.drop(100);
    assert.equal(state().levels.at(-1), 5, 'the reserved ball must drop next');
    assert.deepEqual([state().currentLevel, state().nextLevel], [1, 3]);
    assert.equal(state().boxSkill, 'used');
    s.start('#restartBtn');
    assert.equal(state().boxSkill, 'locked');
  }
}

async function dangerResets() {
  const s = await session('last-second merges', 15);
  // Keep one old ball over the line, away from the merging pairs.
  Matter.Sleeping.set(s.spawn(4, 100, 110), true);
  const tick = () => s.advance(step + 0.001);
  for (let i = 0; i < 180 && s.debug.state().dangerMs < 1370; i++) tick();
  assert.ok(s.debug.state().dangerMs >= 1370);
  s.debug.mergePair(1, 420, 680);
  tick();
  assert.equal(s.debug.state().dangerMs, 0, 'the merging step must not consume grace time');
  for (let i = 0; i < 30; i++) tick();
  assert.ok(s.debug.state().dangerMs >= 490);
  s.debug.mergePair(9, 300, 420);
  tick();
  assert.equal(s.debug.state().state, 'paused');
  s.advance(5000);
  assert.equal(s.debug.state().dangerMs, 0);
  s.get('#continueBtn').fire('click');
  for (let i = 0; i < 83; i++) tick();
  assert.equal(s.debug.state().combo, 2);
  assert.equal(s.debug.state().state, 'playing');
  tick();
  tick();
  assert.equal(s.debug.state().state, 'over', 'persistent danger must still end the round');
  s.get('#restartBtn').fire('click');
  assert.equal(s.debug.state().combo, 0);
  assert.equal(s.debug.state().dangerMs, 0);
}

function loseAndRetry(s) {
  // Hold the pile over the line until both the spawn grace and warning expire.
  Matter.Sleeping.set(s.spawn(4, 100, 110), true);
  for (let i = 0; i < 190 && s.debug.state().state === 'playing'; i++) s.advance();
  assert.equal(s.debug.state().state, 'over');
  s.start('#againBtn');
  assert.equal(s.debug.state().roundPeak, 0);
}

async function highDropRelief() {
  // A direct pair above a deep gap is a merge opportunity, not a high stack.
  const pair = await session('pair above a gap', 106, '111');
  Matter.Sleeping.set(pair.spawn(1, 90, 410), true);
  pair.drop(90);
  assert.equal(pair.debug.state().ballCount, 2);
  assert.equal(pair.debug.state().highDrops, 0);

  const maxLiftLine = tuning === original ? original.dangerY : 186;
  const midpoint = (baseLateLine + maxLiftLine) / 2;
  const cases = [[0, baseLateLine], [4, baseLateLine], [7, midpoint], [10, maxLiftLine], [11, maxLiftLine]];
  for (const [count, target] of cases) {
    const s = await session('high drops ' + count, 107, '1'.repeat(16));
    const opening = s.debug.state().dangerY;
    Matter.Sleeping.set(s.spawn(2, 50, opening + 32 + radii[2]), true);
    for (let i = 0; i < count; i++) {
      s.drop(50);
      // Park each accepted ball away from the lane so only cooldown blocks the retry.
      const ball = s.engine.world.bodies.at(-1);
      Matter.Body.setPosition(ball, { x: 55 + 80 * (i % 7), y: 790 - 80 * Math.floor(i / 7) });
      Matter.Sleeping.set(ball, true);
      s.drop(50);
      assert.equal(s.debug.state().ballCount, i + 2);
      assert.equal(s.debug.state().highDrops, tuning === original ? 0 : Math.min(i + 1, 10));
      for (let tick = 0; tick < 20; tick++) s.advance(step + 0.001);
    }
    assert.equal(s.debug.state().dangerY, opening);
    s.debug.mergePair(8, 330, 395);
    s.advance(step + 0.01);
    assert.equal(s.debug.state().roundPeak, 9);
    for (let tick = 0; tick < 24; tick++) s.advance();
    assert.ok(Math.abs(s.debug.state().dangerY - target) < 1e-6, 'line after ' + count + ' high drops');
    loseAndRetry(s);
    assert.equal(s.debug.state().highDrops, 0);
    assert.equal(s.debug.state().lateLine, baseLateLine);
    assert.equal(s.debug.state().dangerY, opening);
  }
}

async function adaptiveDifficulty() {
  // A draw of 0.43 normally gives level 3. With a full bonus on level 2
  // its range expands from [0.2, 0.4) to [0.175, 0.475).
  const early = await openSession('early losses', 101, '', { tuning, totals, draw: () => 0.43 });
  for (let i = 0; i < 3; i++) {
    early.drop(300);
    early.get('#restartBtn').fire('click');
  }
  assert.equal(early.debug.state().difficulty.early, 0, 'restarts must not farm assistance');
  loseAndRetry(early);
  assert.equal(early.debug.state().difficulty.early, 0, 'one loss does not start a streak bonus');
  loseAndRetry(early);
  assert.ok(early.debug.state().difficulty.early > 0);
  loseAndRetry(early);
  const uniform = [0.2, 0.2, 0.2, 0.2, 0.2];
  const nearLine = early.debug.state().dangerY + 10;
  Matter.Sleeping.set(early.spawn(3, 110, height - 3 - radii[3]), true);
  assert.deepEqual(early.debug.dropChances(), uniform, 'no bias on a low pile');
  Matter.Sleeping.set(early.spawn(6, 110, nearLine + radii[6]), true);
  assert.deepEqual(early.debug.dropChances(), uniform, 'a buried target cannot be paired');
  Matter.Sleeping.set(early.spawn(2, 510, nearLine + radii[2]), true);
  assert.ok(Math.abs(early.debug.dropChances()[1] - 0.30) < 1e-10);
  assert.ok(Math.abs(early.debug.dropChances()[2] - 0.175) < 1e-10);
  assert.equal(early.debug.state().nextLevel, 3);
  early.drop(300);
  assert.equal(early.debug.state().currentLevel, 3);
  assert.equal(early.debug.state().nextLevel, 2);

  const s = await session('stuck on nine', 102);
  assert.equal(s.debug.state().difficulty.early, 0, 'a fresh page forgets earlier losses');
  const openingLine = s.debug.state().dangerY;
  const lateLine = baseLateLine;
  if (tuning === original) assert.equal(openingLine, original.dangerY);
  else {
    assert.equal(openingLine, 333);
    // The same stack should stop triggering a warning as the line rises past it.
    const top = (openingLine + lateLine) / 2;
    Matter.Sleeping.set(s.spawn(1, 75, top + radii[1]), true);
    for (let i = 0; i < 120; i++) s.advance();
    assert.ok(s.debug.state().dangerActive);
  }
  for (let i = 0; i < 2; i++) {
    const preview = s.get('#nextImg').src;
    const { currentLevel, nextLevel } = s.debug.state();
    s.debug.mergePair(8, 300, 630);
    s.advance(step + 0.01);
    assert.equal(s.debug.state().roundPeak, 9);
    // The merge itself consumes no warning time. The line then travels for 400 ms.
    for (let tick = 0; tick < 12; tick++) s.advance();
    assert.ok(Math.abs(s.debug.state().dangerY - (openingLine + lateLine) / 2) < 1e-6);
    for (let tick = 0; tick < 12; tick++) s.advance();
    assert.ok(Math.abs(s.debug.state().dangerY - lateLine) < 1e-6);
    assert.equal(s.debug.state().dangerActive, false);
    assert.equal(s.debug.state().dangerMs, 0);
    assert.equal(s.debug.state().currentLevel, currentLevel);
    assert.equal(s.debug.state().nextLevel, nextLevel);
    assert.equal(s.get('#nextImg').src, preview);
    loseAndRetry(s);
    assert.equal(s.debug.state().dangerY, openingLine, 'retry restores the opening line');
    if (i === 0) assert.equal(s.debug.state().difficulty.late, 0);
  }
  const { early: beforeNine, late } = s.debug.state().difficulty;
  assert.equal(beforeNine, 0);
  assert.ok(late > 0 && late <= 1);

  // A single exposed match near the line. Keep it fixed across the level-nine merge.
  Matter.Sleeping.set(s.spawn(3, 80, nearLine + radii[3]), true);
  assert.deepEqual(s.debug.dropChances(), uniform);
  const { currentLevel, nextLevel } = s.debug.state();
  s.debug.mergePair(8, 300, 630);
  s.advance(step + 0.01);
  assert.equal(s.debug.state().currentLevel, currentLevel);
  assert.equal(s.debug.state().nextLevel, nextLevel);
  const single = s.debug.dropChances();
  assert.ok(single[2] > 0.2 && single[2] <= 0.3 + 1e-10);
  Matter.Sleeping.set(s.spawn(2, 520, nearLine + radii[2]), true);
  const chances = s.debug.dropChances();
  assert.ok(chances[1] > 0.2 && chances[2] > 0.2);
  assert.ok(chances[1] + chances[2] <= 0.5 + 1e-10, 'matches share the probability boost');
  assert.ok(Math.abs(chances.reduce((sum, p) => sum + p, 0) - 1) < 1e-10);
  s.drop(300);
  assert.equal(s.debug.state().currentLevel, nextLevel, 'honor the announced preview');

  // Merge the existing nine into a red center, then keep playing past the win.
  s.spawn(9, 300, 630 - 2 * radii[9] + 5);
  s.advance(step + 0.01);
  assert.equal(s.debug.state().state, 'paused');
  s.get('#continueBtn').fire('click');
  assert.equal(s.debug.state().roundPeak, 10);
  assert.deepEqual(s.debug.dropChances(), uniform);
  loseAndRetry(s);
  assert.equal(s.debug.state().difficulty.early, 0, 'a continued win is not a loss');
  assert.ok(s.debug.state().difficulty.late < late, 'a win reduces assistance');
}

async function boundaryVelocities() {
  // Inject beyond the thick wall so this exercises containment independently of Matter's solver.
  for (const [x, y, vx, vy] of [[-150, 435, -3, 2], [750, 435, -3, 2], [400, 1000, 2, 3], [400, 1000, 2, -3]]) {
    const s = await session('hard boundary', 5);
    const ball = s.spawn(1, x, y);
    Matter.Body.setVelocity(ball, { x: vx, y: vy });
    s.advance();
    if (x < 0 || x > width) {
      assert.equal(ball.position.x, x < 0 ? ball.circleRadius : width - ball.circleRadius);
      assert.ok(x < 0 ? ball.velocity.x === 0 : ball.velocity.x < -2);
      assert.ok(ball.velocity.y > 1);
    } else {
      assert.equal(ball.position.y, height - ball.circleRadius);
      assert.ok(vy > 0 ? ball.velocity.y === 0 : ball.velocity.y < -2);
      assert.ok(ball.velocity.x > 1);
    }
  }
}

async function supports() {
  const cases = [[2, 5, -2], [2, 5, 2]];
  for (let top = 1; top <= 10; top++) {
    for (let bottom = 1; bottom <= 10; bottom++) {
      if (top !== bottom || top === 10) cases.push([top, bottom, 0]);
    }
  }
  let slowest = 0;
  for (const [top, bottom, offset] of cases) {
    const s = await session('single support', 19);
    const lower = s.spawn(bottom, 300, height - radii[bottom]);
    const upper = s.spawn(top, 300 + offset, height - 2 * radii[bottom] - radii[top] - 8);
    let contactStep, rollStep;
    for (let i = 0; i < 150; i++) {
      s.advance();
      if (contactStep === undefined && Matter.Query.collides(upper, [lower]).length) contactStep = i;
      const dx = upper.position.x - lower.position.x;
      if (Math.abs(dx) > (radii[top] + radii[bottom]) / 2) {
        if (offset) assert.equal(Math.sign(dx), Math.sign(offset));
        rollStep = i;
        break;
      }
    }
    const elapsed = rollStep - contactStep;
    assert.ok(elapsed >= 0 && elapsed <= 120, `roll time for ${top} on ${bottom}: ${elapsed} steps`);
    if (!offset) slowest = Math.max(slowest, elapsed);
  }
  console.log('91 centered combinations passed; slowest roll in seconds:', (slowest / 60).toFixed(2));
  for (const pocket of ['two balls', 'wall and ball']) {
    const s = await session(pocket, 9);
    s.spawn(9, radii[9], height - radii[9]);
    s.spawn(8, width - radii[8], height - radii[8]);
    // Keep the test ball wider than the opening between the two supports.
    const gap = width - 2 * (radii[9] + radii[8]);
    const bridge = radii.findIndex((r, level) => level >= 2 && r * 2 > gap + 8);
    const upper = pocket === 'two balls'
      ? s.spawn(bridge, 2 * radii[9] + gap / 2, 480)
      : s.spawn(1, 32, 485);
    for (let i = 0; i < 450; i++) s.advance();
    // The detector skips pairs of sleeping bodies. Check their actual shapes.
    const contacts = Matter.Query.collides(upper, s.engine.world.bodies.filter(b => b !== upper));
    assert.equal(contacts.length, 2, pocket + ' must be supported on both sides');
    assert.equal(contacts.some(p => p.bodyA.isStatic || p.bodyB.isStatic), pocket === 'wall and ball');
    const { x, y } = upper.position;
    for (let i = 0; i < 120; i++) {
      s.advance();
      assert.ok(Math.hypot(upper.position.x - x, upper.position.y - y) < 1, pocket + ' drift');
    }
  }
}

async function densePiles() {
  // These queues still leave a dense pile after the combo clears have settled.
  // Use a separate dense fixture for each geometry, keeping the same thresholds.
  const seeds = tuning === original ? [17, 98, 111, 180, 183] : [331, 368, 421, 464, 470];
  for (const seed of seeds) {
    const choose = randomFrom(seed);
    let queue = '';
    for (let i = 0; i < 120; i++) queue += 1 + Math.floor(choose() * 3);
    const s = await session('dense pile', seed, queue);
    for (let i = 0; i < 75; i++) {
      s.drop(35 + (i % 7) * 87 + (choose() - 0.5) * 20);
      for (let j = 0; j < 23; j++) s.advance();
      if (s.debug.state().ballCount >= 25) break;
    }
    for (let i = 0; i < 550; i++) s.advance();
    const pile = s.engine.world.bodies.filter(b => !b.isStatic);
    assert.ok(pile.length >= 18, 'dense fixture needs at least 18 balls');
    const poses = pile.map(b => ({ ...b.position, angle: b.angle }));
    for (let i = 0; i < 180; i++) {
      s.advance();
      assert.equal(s.debug.state().state, 'playing');
      assert.equal(s.debug.state().ballCount, pile.length);
      pile.forEach((b, j) => {
        const { x, y, angle } = poses[j];
        assert.ok(Math.hypot(b.position.x - x, b.position.y - y) < 0.1, `pile ${seed}: position jitter`);
        assert.ok(b.circleRadius * Math.abs(b.angle - angle) < 0.1, `pile ${seed}: rotation jitter`);
      });
    }
  }
}

async function wakeAfterContactChanges() {
  const s = await session('changing supports', 27);
  const base = s.spawn(6, 100, 740);
  const upper = s.spawn(1, 35, 590);
  const far = s.spawn(2, 545, 790);
  for (let i = 0; i < 420; i++) s.advance();
  assert.ok(upper.isSleeping && far.isSleeping);
  assert.equal(Matter.Query.collides(upper, [base]).length, 1);

  const startY = upper.position.y;
  const partner = s.spawn(6, base.position.x + 2 * radii[6] - 1, base.position.y);
  Matter.Body.setVelocity(partner, { x: -0.1, y: 0 });
  for (let i = 0; i < 100; i++) {
    s.advance();
    assert.ok(far.isSleeping, 'distant merge woke a resting ball');
  }
  assert.equal(s.debug.state().score, points[7]);
  assert.ok(upper.position.y > startY + 100, 'sleeping ball hung above removed support');

  const startX = far.position.x;
  s.spawn(1, startX - 25, far.position.y - 180);
  for (let i = 0; i < 90; i++) s.advance();
  assert.ok(Math.abs(far.position.x - startX) > 1, 'impact failed to move the sleeping ball');

  s.get('#restartBtn').fire('click');
  assert.equal(s.engine.pairs.list.length, 0);
  s.drop(300);
  for (let i = 0; i < 120; i++) s.advance();
  assert.equal(s.debug.state().ballCount, 1);
  assert.ok(s.debug.bodies()[0].y > 740, 'fresh round must still collide with the floor');
}

(async () => {
  radii = (await session('dimensions', 0)).debug.radii;
  // Captured from the two original escaping rounds, in drop order.
  await play('alternating', 38, '2411344125452234341313232413311532351312445543443131434435535155');
  await play('right', 40, '25132515153143544455312422432242411311534215333525543235113');
  await boundaryVelocities();
  await inputAndMotion();
  await comboClears();
  await rapidDrops();
  await boxSkill();
  await dangerResets();
  await highDropRelief();
  await adaptiveDifficulty();
  await supports();
  await densePiles();
  await wakeAfterContactChanges();
  await floorMerges();
  console.log('Passed seeds 38/40, input, combos, clears, danger resets, interpolation, rolling, supports, and 144 floor merges.');
  for (const mode of ['left', 'right', 'alternating', 'random', 'crowded']) {
    for (let seed = 1; seed <= 40; seed++) await play(mode, seed);
  }
  assert.ok(totals.gameOvers > 0, 'danger line never ended a round');
  console.log(totals);
})().catch(error => { console.error(error); process.exitCode = 1; });
