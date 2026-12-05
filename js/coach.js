/* The coach: a line-art robot on a plot, driven by a stretch's steps.
 * createCoach(stretch) -> { svg, update(tSeconds) -> { cue, rep, step } }
 */
const NS = 'http://www.w3.org/2000/svg';
const C = { bg: '#0b0b0b', fg: '#f2f2f2', dim: '#8a8a8a', line: '#2a2a2a', key: '#4e4e4e', accent: '#ff6a1a' };
const MONO = { 'font-family': 'ui-monospace, Menlo, monospace' };
const D2R = Math.PI / 180;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
const setLine = (l, a, b) => { l.setAttribute('x1', a.x); l.setAttribute('y1', a.y); l.setAttribute('x2', b.x); l.setAttribute('y2', b.y); };
const pts = (...ps) => ps.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
const thin = (attrs) => ({ 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke', ...attrs });
const easeSine = t => 0.5 - 0.5 * Math.cos(Math.PI * t);

/* ---------- Timeline: steps -> pose at time t ---------- */
function makeTimeline(stretch) {
  const steps = [];
  let prev = REST, t0 = 0;
  for (const s of stretch.steps) {
    const to = s.to || prev;
    steps.push({ ...s, to, t0 });
    t0 += s.dur;
    prev = to;
  }
  steps.forEach((s, i) => { s.from = i ? steps[i - 1].to : steps[steps.length - 1].to; });
  const cycle = t0;
  const peak = (steps.find(s => s.hold) || steps[0]).to;

  function at(t) {
    const c = ((t % cycle) + cycle) % cycle;
    let i = steps.findIndex(s => c < s.t0 + s.dur);
    if (i < 0) i = steps.length - 1;
    const s = steps[i];
    const u = Math.min(1, (c - s.t0) / s.dur);
    let P;
    if (reduceMotion.matches) {
      P = { ...peak };
    } else {
      const k = easeSine(u);
      P = {};
      for (const key in REST) P[key] = s.from[key] + (s.to[key] - s.from[key]) * k;
      if (s.arc) { const a = s.arc * Math.sin(Math.PI * u); P.bL += a; P.bR += a; }
      if (s.pulse) { const e = 0.5 - 0.5 * Math.cos(2 * Math.PI * u); for (const key in s.pulse) P[key] += s.pulse[key] * e; }
    }
    return { P, step: s, i, c, rep: Math.floor(t / cycle) + 1 };
  }
  return { cycle, steps, at };
}

/* ---------- Skeleton: pose params -> joint positions (viewBox 0 0 400 600) ---------- */
const GROUND = 560, UPPER = 78, FORE = 72, THIGH = 98, SHIN = 94;

function rot(p, c, deg) {
  const a = deg * D2R, s = Math.sin(a), co = Math.cos(a);
  const dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co };
}
// Two-bone IK for a leg; side +1 bends the knee toward -x (viewer's left), -1 toward +x.
function ik(h, a, l1, l2, side) {
  const dx = a.x - h.x, dy = a.y - h.y;
  const d = Math.min(Math.hypot(dx, dy), l1 + l2 - 0.01);
  const A = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
  const t = Math.atan2(dy, dx) + side * A;
  return { x: h.x + l1 * Math.cos(t), y: h.y + l1 * Math.sin(t) };
}
function arm(s, aDeg, bDeg, dir) {
  const a = aDeg * D2R, a2 = (aDeg + bDeg) * D2R;
  const elb = { x: s.x + dir * UPPER * Math.sin(a), y: s.y + UPPER * Math.cos(a) };
  const wr = { x: elb.x + dir * FORE * Math.sin(a2), y: elb.y + FORE * Math.cos(a2) };
  const ha = { x: wr.x + dir * 16 * Math.sin(a2), y: wr.y + 16 * Math.cos(a2) };
  return [elb, wr, ha];
}

function solve(P) {
  const pelvis = { x: 200, y: 350 - P.rise + 44 * P.squat }; // squat lowers the hips
  const J = { pelvis };
  J.hipL = { x: 182, y: pelvis.y }; J.hipR = { x: 218, y: pelvis.y };
  J.anL = { x: 178, y: 542 - P.rise }; J.anR = { x: 222, y: 542 - P.rise };
  J.knL = ik(J.hipL, J.anL, THIGH, SHIN, 1);
  J.knR = ik(J.hipR, J.anR, THIGH, SHIN, -1);
  J.toL = { x: 160, y: GROUND }; J.toR = { x: 240, y: GROUND };

  // Upper body built upright relative to the pelvis, then leaned about it.
  const Y = (y) => pelvis.y + (y - 350);
  const up = {
    neck: { x: 200, y: Y(210) },
    neckTop: { x: 200, y: Y(192) },
    shL: { x: 168, y: Y(214) - P.shrug },
    shR: { x: 232, y: Y(214) - P.shrug },
  };
  [up.elL, up.wrL, up.haL] = arm(up.shL, P.aL, P.bL, -1);
  [up.elR, up.wrR, up.haR] = arm(up.shR, P.aR, P.bR, 1);
  up.head = rot({ x: 200, y: Y(166) }, up.neckTop, P.tilt);
  up.t1 = { x: up.shL.x - 6, y: up.shL.y - 4 };
  up.t2 = { x: up.shR.x + 6, y: up.shR.y - 4 };
  up.t3 = { x: 224, y: pelvis.y + 6 };
  up.t4 = { x: 176, y: pelvis.y + 6 };
  for (const k in up) J[k] = rot(up[k], pelvis, P.lean);
  J.headAngle = P.lean + P.tilt;
  J.lean = P.lean;
  return J;
}

/* ---------- Plot frame ---------- */
function plotFrame(svg) {
  const defs = el('defs', {}, svg);
  // Fine engraving hatch inside the limbs: 4px pitch, hairline.
  const pat = el('pattern', { id: 'hatch', patternUnits: 'userSpaceOnUse', width: 4, height: 4 }, defs);
  el('rect', { width: 4, height: 4, fill: C.bg }, pat);
  el('path', { d: 'M-1,1 l2,-2 M0,4 l4,-4 M3,5 l2,-2', stroke: '#2c2c2c', 'stroke-width': 0.7 }, pat);

  const g = el('g', thin({ stroke: C.line }), svg);
  for (let x = 40; x <= 360; x += 40)
    for (let y = 40; y <= 520; y += 40)
      el('path', { d: `M${x - 3},${y} h6 M${x},${y - 3} v6` }, g);

  const L = 14, x0 = 14, y0 = 12, x1 = 386, y1 = 588;
  el('path', thin({ stroke: C.dim, fill: 'none', d: `M${x0},${y0 + L} V${y0} H${x0 + L} M${x1 - L},${y0} H${x1} V${y0 + L} M${x1},${y1 - L} V${y1} H${x1 - L} M${x0 + L},${y1} H${x0} V${y1 - L}` }), svg);

  const r = el('g', thin({ stroke: C.line }), svg);
  for (let y = 40; y <= GROUND; y += 10) el('line', { x1: x0, y1: y, x2: x0 + (y % 50 === 0 ? 8 : 4), y2: y }, r);

  el('line', thin({ x1: 40, y1: GROUND, x2: 360, y2: GROUND, stroke: C.dim }), svg);
  for (let x = 48; x < 360; x += 16) el('line', thin({ x1: x, y1: GROUND + 1, x2: x - 8, y2: GROUND + 9, stroke: C.line }), svg);
  el('line', thin({ x1: 200, y1: 24, x2: 200, y2: GROUND + 20, stroke: C.line, 'stroke-dasharray': '6 6' }), svg);
}

/* ---------- Robot parts ---------- */
function robotHead(svg) {
  const g = el('g', {}, svg);
  el('line', { x1: 0, y1: -28, x2: 0, y2: -40, stroke: C.fg, 'stroke-width': 1.1 }, g);
  const tip = el('rect', { x: -3.5, y: -46, width: 7, height: 7, fill: C.fg, stroke: C.fg, 'stroke-width': 1 }, g);
  for (const x of [-32, 26]) {
    el('rect', { x, y: -9, width: 6, height: 18, rx: 1, fill: C.bg, stroke: C.fg, 'stroke-width': 1.1 }, g);
    el('path', { d: `M${x + 1.5},-4 h3 M${x + 1.5},0 h3 M${x + 1.5},4 h3`, stroke: C.key, 'stroke-width': 0.6 }, g);
  }
  el('rect', { x: -26, y: -28, width: 52, height: 54, rx: 12, fill: C.bg, stroke: C.fg, 'stroke-width': 1.4 }, g);
  el('rect', { x: -23, y: -25, width: 46, height: 48, rx: 9.5, fill: 'none', stroke: C.key, 'stroke-width': 0.6 }, g); // keyline
  const tr = el('g', { fill: 'none', stroke: C.dim, 'stroke-width': 0.8 }, g);
  el('path', { d: 'M-18,-13 V-17 l5,-5 H-5 M18,-13 V-17 l-5,-5 H5 M0,-27 V-18' }, tr);
  for (const [x, y] of [[-5, -22], [5, -22], [0, -17]]) el('circle', { cx: x, cy: y, r: 1.4, fill: C.bg }, tr);
  el('rect', { x: -21, y: -12, width: 42, height: 18, rx: 3, fill: C.bg, stroke: C.fg, 'stroke-width': 1.1 }, g);
  el('rect', { x: -19, y: -10, width: 38, height: 14, rx: 1.5, fill: 'none', stroke: C.key, 'stroke-width': 0.5 }, g);
  el('path', { d: 'M-8,12 h16 M-8,15 h16 M-8,18 h16 M-5,21 h10', stroke: C.dim, 'stroke-width': 0.8 }, g);

  const eyes = el('g', {}, g);
  const eye = { stroke: C.accent, 'stroke-width': 2.6, 'stroke-linecap': 'square', fill: 'none' };
  const E = {
    open: el('path', { d: 'M-13,-6.5 h6 v7 h-6 Z M7,-6.5 h6 v7 h-6 Z', fill: C.accent }, eyes),
    happy: el('path', { d: 'M-14.5,-0.5 l4.5,-4.5 l4.5,4.5 M5.5,-0.5 l4.5,-4.5 l4.5,4.5', ...eye }, eyes),
    closed: el('path', { d: 'M-14,-2.5 h8 M6,-2.5 h8', ...eye }, eyes),
  };
  let shown = '';
  return function update(J, mood, t) {
    g.setAttribute('transform', `translate(${J.head.x},${J.head.y}) rotate(${J.headAngle}) scale(1.15)`);
    const blink = (mood === 'open' || mood === 'up') && (t % 3.7) < 0.14;
    const m = blink ? 'closed' : mood === 'up' ? 'open' : mood;
    if (m !== shown) { for (const k in E) E[k].setAttribute('display', k === m ? 'inline' : 'none'); shown = m; }
    eyes.setAttribute('transform', `translate(0,${mood === 'up' ? -1.5 : 0})`);
    tip.setAttribute('fill', Math.floor(t * 2) % 2 ? C.fg : C.bg);
  };
}

function chestCircuit(svg) {
  const g = el('g', {}, svg);
  const tr = el('g', { fill: 'none', stroke: C.dim, 'stroke-width': 0.9 }, g);
  el('path', { d:
    'M-3,34 V22 l-10,-10 H-26 M3,34 V22 l10,-10 H26 ' +
    'M-7,41 H-15 l-6,6 V78 M7,41 H15 l6,6 V78 ' +
    'M0,48 V96 l-6,6 V116' }, tr);
  for (const [x, y] of [[-26, 12], [26, 12], [-21, 78], [21, 78], [-6, 116]]) el('circle', { cx: x, cy: y, r: 1.8, fill: C.bg }, tr);
  el('rect', { x: -7, y: 34, width: 14, height: 14, fill: C.bg, stroke: C.fg, 'stroke-width': 1.1 }, g);
  el('rect', { x: -5.5, y: 35.5, width: 11, height: 11, fill: 'none', stroke: C.key, 'stroke-width': 0.5 }, g);
  const charge = el('rect', { x: -3.5, y: 37.5, width: 7, height: 7, fill: C.accent }, g);
  return function update(J, hold) {
    g.setAttribute('transform', `translate(${(J.shL.x + J.shR.x) / 2},${(J.shL.y + J.shR.y) / 2}) rotate(${J.lean})`);
    charge.setAttribute('display', hold ? 'inline' : 'none');
  };
}

function robotBody(svg, { label = 'FIG.01  FRONT ELEVATION' } = {}) {
  /* Premium line: like an engraved technical drawing. A crisp hairline
   * outline, a dark gap, then a fainter keyline inside it, and a fine hatch
   * in the middle. Each limb is the same capsule drawn as stacked strokes. */
  const SW = 1.4, GAP = 2, KL = 0.6;
  function capsules(defs) {
    const layer = (stroke) => el('g', { stroke, 'stroke-linecap': 'round' }, svg);
    const L = [layer(C.fg), layer(C.bg), layer(C.key), layer('url(#hatch)')];
    return defs.map(([a, b, w]) => {
      const widths = [w, w - 2 * SW, w - 2 * (SW + GAP), w - 2 * (SW + GAP + KL)];
      return { a, b, lines: L.map((g, k) => el('line', { 'stroke-width': widths[k] }, g)) };
    });
  }
  const legs = capsules([
    ['hipL', 'knL', 34], ['hipR', 'knR', 34],
    ['knL', 'anL', 26], ['knR', 'anR', 26],
    ['anL', 'toL', 14], ['anR', 'toR', 14],
    ['neck', 'neckTop', 18],
  ]);
  const torso = el('path', { fill: C.bg, stroke: C.fg, 'stroke-width': SW, 'stroke-linejoin': 'round' }, svg);
  const torsoKey = el('path', { fill: 'none', stroke: C.key, 'stroke-width': KL, 'stroke-linejoin': 'round' }, svg);
  const chest = chestCircuit(svg);
  const head = robotHead(svg);
  const arms = capsules([
    ['shL', 'elL', 24], ['shR', 'elR', 24],
    ['elL', 'wrL', 19], ['elR', 'wrR', 19],
    ['wrL', 'haL', 16], ['wrR', 'haR', 16],
  ]);
  const jointKeys = ['shL', 'shR', 'elL', 'elR', 'wrL', 'wrR', 'hipL', 'hipR', 'knL', 'knR', 'anL', 'anR'];
  // Joints as rivets: a ring with a pin in the middle.
  const joints = jointKeys.map(k => {
    const g = el('g', {}, svg);
    el('circle', { r: 4.2, fill: C.bg, stroke: C.fg, 'stroke-width': 1 }, g);
    el('circle', { r: 1.3, fill: C.dim }, g);
    return { k, g };
  });
  const fig = el('text', { x: 40, y: GROUND + 34, fill: C.dim, 'font-size': 12, 'letter-spacing': '1', ...MONO }, svg);
  fig.textContent = label;

  return function update(J, step, t) {
    for (const s of [...legs, ...arms]) for (const l of s.lines) setLine(l, J[s.a], J[s.b]);
    const quad = [J.t1, J.t2, J.t3, J.t4];
    torso.setAttribute('d', `M${pts(J.t1)} L${pts(J.t2)} L${pts(J.t3)} L${pts(J.t4)} Z`);
    // Keyline: the torso outline pulled ~4px in towards its centre.
    const cx = quad.reduce((a, p) => a + p.x, 0) / 4, cy = quad.reduce((a, p) => a + p.y, 0) / 4;
    const inset = quad.map(p => { const d = Math.hypot(cx - p.x, cy - p.y) || 1; return { x: p.x + (cx - p.x) * 4.5 / d, y: p.y + (cy - p.y) * 4.5 / d }; });
    torsoKey.setAttribute('d', `M${inset.map(p => pts(p)).join(' L')} Z`);
    chest(J, !!step.hold);
    head(J, step.mood || 'open', t);
    for (const j of joints) j.g.setAttribute('transform', `translate(${J[j.k].x.toFixed(2)},${J[j.k].y.toFixed(2)})`);
  };
}

/* ---------- Hand trace: square plot dots + block cursors ---------- */
function handTrail(svg, tl, { target = false } = {}) {
  const N = 90;
  const samples = Array.from({ length: N + 1 }, (_, i) => solve(tl.at(tl.cycle * i / N - 1e-6 * (i === N)).P));
  if (target) {
    const top = Math.min(...samples.map(s => Math.min(s.haL.y, s.haR.y)));
    el('line', thin({ x1: 30, y1: top, x2: 370, y2: top, stroke: C.line, 'stroke-dasharray': '4 6' }), svg);
    el('text', { x: 370, y: top - 8, fill: C.dim, 'font-size': 12, 'text-anchor': 'end', ...MONO }, svg).textContent = 'TARGET';
  }
  for (const side of ['haL', 'haR']) {
    el('polyline', { points: pts(...samples.map(s => s[side])), fill: 'none', stroke: C.dim, 'stroke-width': 1.6, 'stroke-dasharray': '1.6 6' }, svg);
  }
  const dot = { fill: 'none', stroke: C.accent, 'stroke-width': 3.6, 'stroke-dasharray': '3.6 4.4' };
  const tL = el('polyline', dot, svg), tR = el('polyline', dot, svg);
  const cursors = [el('rect', { width: 9, height: 9, fill: C.accent }), el('rect', { width: 9, height: 9, fill: C.accent })];
  return {
    cursors,
    update(c, J) {
      const n = Math.max(1, Math.floor(c / tl.cycle * N));
      const tr = samples.slice(0, n + 1);
      tL.setAttribute('points', pts(...tr.map(s => s.haL), J.haL));
      tR.setAttribute('points', pts(...tr.map(s => s.haR), J.haR));
      cursors[0].setAttribute('x', J.haL.x - 4.5); cursors[0].setAttribute('y', J.haL.y - 4.5);
      cursors[1].setAttribute('x', J.haR.x - 4.5); cursors[1].setAttribute('y', J.haR.y - 4.5);
    },
  };
}

/* ---------- Coach ---------- */
function createCoach(stretch) {
  const tl = makeTimeline(stretch);
  const svg = el('svg', { viewBox: '0 0 400 600', preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true' });
  plotFrame(svg);
  const trail = stretch.trail ? handTrail(svg, tl, { target: stretch.target }) : null;
  const body = robotBody(svg);
  if (trail) trail.cursors.forEach(c => svg.appendChild(c)); // cursors sit above the hands
  return {
    svg,
    cycle: tl.cycle,
    update(t) {
      const s = tl.at(t);
      const J = solve(s.P);
      if (trail) trail.update(s.c, J);
      body(J, s.step, t);
      return { cue: s.step.cue, rep: s.rep, step: s.step };
    },
  };
}
