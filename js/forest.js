/* ASCII forest along the bottom of the setup screen: a row of pines, a cat
 * that wanders between them, sits, flicks its tail, and now and then pounces
 * at a firefly. Drawn by ascii.js on the same 16 px character grid as the
 * background field, so it reads as part of it.
 *
 * Shown only on the setup screen, and only when there is empty space between
 * the setup content and the bottom bar (never behind text or buttons).
 *
 * AsciiForest.frame(t, cols, cell, still) -> null | { top, cells: [[x, y, ch, colour], ...] }
 */
const AsciiForest = (() => {
  const TREE = ['#454545', '#3a3a3a'];   // front / back pines
  const TRUNK = '#333333';
  const GROUND = '#2c2c2c';
  const CAT = '#a8a8a8';
  const FLY = '#ff6a1a', FLY_DIM = '#7a3510';
  const MAX_H = 8;                       // tallest pine, rows (incl. trunk)

  // Deterministic layout per width, so trees don't jump on every frame.
  function rng(seed) {
    return () => { seed |= 0; seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  let layoutCols = -1, trees = [], ground = [];
  function layout(cols) {
    if (cols === layoutCols) return;
    layoutCols = cols;
    const r = rng(1804);
    trees = [];
    for (let x = 1 + Math.floor(r() * 4); x < cols - 2; x += 5 + Math.floor(r() * 9)) {
      trees.push({ x, h: 4 + Math.floor(r() * (MAX_H - 3)), back: r() < 0.4 });
    }
    ground = Array.from({ length: cols }, () => {
      const v = r();
      return v < 0.55 ? '.' : v < 0.7 ? ',' : v < 0.8 ? "'" : v < 0.86 ? '"' : ' ';
    });
  }

  // A pine h rows tall: "^", "/^\", "/^\", "//^\\", ... then a trunk "|".
  function pine(cells, cx, base, h, colour) {
    const canopy = h - 1;
    for (let k = 0; k < canopy; k++) {
      const y = base - h + 1 + k;
      const a = Math.ceil(k / 2);
      if (k === 0) { cells.push([cx, y, '^', colour]); continue; }
      for (let i = 1; i <= a; i++) { cells.push([cx - i, y, '/', colour]); cells.push([cx + i, y, '\\', colour]); }
      cells.push([cx, y, '^', colour]);
    }
    cells.push([cx, base, '|', TRUNK]);
  }

  /* ---- Cat sprites (facing right; mirrored for left). Spaces are see-through. */
  const S = {
    walkA: ['      /\\_/\\', ' ~\\__( o.o)', '   /\\  /\\'],
    walkB: ['      /\\_/\\', ' ~\\__( o.o)', '   ||  ||'],
    sit: ['   /\\_/\\', '  ( o.o)', ' ~(_  _)'],
    sitTail: ['   /\\_/\\', '  ( o.o)', ' -(_  _)'],
    pounce: ['      /\\_/\\', ' ~\\__( >.<)', '  //    \\\\'],
  };
  const SWAP = { '/': '\\', '\\': '/', '(': ')', ')': '(', '<': '>', '>': '<' };
  const W = Math.max(...Object.values(S).flat().map(l => l.length));
  const mirror = (lines) => lines.map(l => [...l.padEnd(W)].reverse().map(c => SWAP[c] || c).join(''));
  const sprite = (name, face, eyes) => {
    let lines = S[name];
    if (eyes) lines = lines.map(l => l.replace('o.o', eyes));
    return face > 0 ? lines : mirror(lines);
  };

  /* ---- Cat behaviour: walk to a spot, sit (blink, tail flicks), sometimes
   * a firefly drifts in and the cat pounces at it; repeat. */
  const cat = { x: 6, face: 1, state: 'sit', until: 0, target: 6, step: 0, lastStep: 0 };
  const fly = { on: false, x: 0, y: 0, vx: 0, vy: 0, t0: 0 };
  const rand = (a, b) => a + Math.random() * (b - a);

  function think(t, cols, groundRow) {
    const maxX = Math.max(2, cols - W - 2);
    if (cat.x > maxX) cat.x = maxX;
    if (cat.state === 'walk') {
      if (t - cat.lastStep >= 0.22) {
        cat.lastStep = t; cat.step++;
        cat.x += cat.face;
        if (cat.x === cat.target || cat.x <= 1 || cat.x >= maxX) { cat.state = 'sit'; cat.until = t + rand(2.5, 5); }
      }
    } else if (cat.state === 'sit' && t >= cat.until) {
      if (!fly.on && Math.random() < 0.5) {
        // A firefly drifts in near the cat's head; the cat watches, then pounces.
        fly.on = true; fly.t0 = t;
        fly.x = cat.x + (cat.face > 0 ? W + 3 : -4); fly.y = groundRow - 5;
        fly.vx = -cat.face * 0.6; fly.vy = 0.25;
        cat.state = 'watch'; cat.until = t + 1.6;
      } else {
        cat.target = Math.round(rand(2, maxX));
        if (Math.abs(cat.target - cat.x) < 4) cat.target = cat.x > maxX / 2 ? 2 : maxX;
        cat.face = cat.target > cat.x ? 1 : -1;
        cat.state = 'walk'; cat.lastStep = t;
      }
    } else if (cat.state === 'watch' && t >= cat.until) {
      cat.state = 'pounce'; cat.until = t + 0.45;
      fly.vx = cat.face * 4; fly.vy = -3; // it gets away
    } else if (cat.state === 'pounce' && t >= cat.until) {
      cat.x = Math.max(1, Math.min(maxX, cat.x + cat.face * 2));
      cat.state = 'happy'; cat.until = t + 1.4;
    } else if (cat.state === 'happy' && t >= cat.until) {
      cat.state = 'sit'; cat.until = t + rand(1.5, 3);
    }
  }

  let lastT = 0;
  function moveFly(t) {
    const dt = Math.min(0.2, t - lastT);
    if (!fly.on) return;
    // Wobbly drift; the cat's watch phase pulls it gently towards the head.
    fly.x += fly.vx * dt + Math.sin(t * 3.1) * 0.05;
    fly.y += fly.vy * dt + Math.cos(t * 2.3) * 0.04;
    if (cat.state === 'watch') fly.vx *= 0.9;
    if (t - fly.t0 > 6) fly.on = false;
  }

  // Ambient fireflies among the trees: slow drift, blinking.
  const amb = Array.from({ length: 5 }, (_, i) => ({ fx: Math.random(), fy: Math.random(), ph: i * 1.3, sp: rand(0.05, 0.12) }));

  function frame(t, cols, cell, still) {
    const screen = document.body.dataset.screen || 'setup';
    if (screen !== 'setup') return null;
    const bar = document.querySelector('footer.bar.bottom');
    const barTop = bar ? bar.getBoundingClientRect().top : innerHeight;
    const groundRow = Math.floor(barTop / cell) - 1;
    // Room between the setup content and the bottom bar decides the forest's height.
    const foot = document.querySelector('.setup-foot');
    const contentBottom = foot ? foot.getBoundingClientRect().bottom : 0;
    const room = groundRow - Math.ceil((contentBottom + 12) / cell); // free rows above the ground
    const maxH = Math.min(MAX_H, room);
    if (maxH < 4) return null;
    layout(cols);

    const cells = [];
    const top = groundRow - maxH;
    // Back pines first, then front ones, so front trunks/branches win.
    for (const back of [true, false]) {
      for (const tr of trees) if (tr.back === back) pine(cells, tr.x, groundRow - 1, Math.min(tr.h, maxH), TREE[back ? 1 : 0]);
    }
    for (let x = 0; x < cols; x++) if (ground[x] !== ' ') cells.push([x, groundRow, ground[x], GROUND]);

    // Ambient fireflies.
    for (const a of amb) {
      const on = still ? 1 : Math.sin(t * 1.7 + a.ph);
      if (on < 0.2) continue;
      const x = Math.round(((a.fx + (still ? 0 : t * a.sp * 0.02)) % 1) * cols);
      const y = top + 1 + Math.round(a.fy * (maxH - 3) + (still ? 0 : Math.sin(t * 0.6 + a.ph)));
      cells.push([x, y, on > 0.8 ? '*' : '·', on > 0.8 ? FLY : FLY_DIM]);
    }

    // Cat.
    if (!still) { think(t, cols, groundRow); moveFly(t); }
    lastT = t;
    let name = 'sit', eyes = null, lift = 0;
    if (cat.state === 'walk') name = cat.step % 2 ? 'walkB' : 'walkA';
    else if (cat.state === 'pounce') { name = 'pounce'; lift = 1; }
    else {
      name = (cat.state === 'sit' && Math.sin(t * 2.2) > 0.85) ? 'sitTail' : 'sit';
      if (cat.state === 'happy') eyes = '^.^';
      else if (cat.state === 'watch') eyes = 'O.O';
      else if (t % 4 < 0.18) eyes = '-.-'; // blink
    }
    const lines = sprite(name, cat.face, eyes);
    const y0 = groundRow - lines.length - lift;
    // The cat hides whatever is behind it (not see-through inside its outline).
    const occupied = new Set();
    lines.forEach((l, j) => {
      const first = l.search(/\S/), lastNs = l.length - 1 - [...l].reverse().join('').search(/\S/);
      for (let i = first; i >= 0 && i <= lastNs; i++) occupied.add(`${cat.x + i},${y0 + j}`);
    });
    const out = cells.filter(([x, y]) => !occupied.has(`${x},${y}`));
    lines.forEach((l, j) => {
      for (let i = 0; i < l.length; i++) if (l[i] !== ' ') out.push([cat.x + i, y0 + j, l[i], CAT]);
    });
    if (fly.on) {
      const blink = Math.sin(t * 9) > -0.3;
      out.push([Math.round(fly.x), Math.round(fly.y), blink ? '*' : '·', blink ? FLY : FLY_DIM]);
    }
    return { top, cells: out };
  }

  return { frame };
})();
