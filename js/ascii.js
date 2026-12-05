/* ASCII background: a slow, dim field of characters drifting behind the app,
 * like a terminal idling. Drawn on one fixed canvas at ~12 fps.
 *
 * - Plasma from a few moving sine waves, mapped to " .·:-=+*#".
 * - A few white highlights wander on their own, gliding from one part of the
 *   screen to another and lighting up the characters they pass over.
 * - Near the pointer the field brightens a little, so it feels alive.
 * - Very low contrast: text on top always reads first.
 * - On the setup screen, an ASCII forest with a cat runs along the bottom
 *   (js/forest.js); the field is left out of that band so it reads cleanly.
 * - prefers-reduced-motion: one still frame. Hidden tab: no drawing.
 */
(() => {
  const canvas = document.getElementById('ascii');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const CHARS = ' .·:-=+*#';
  const CELL = 16;           // px per character cell (CSS px)
  const FPS = 12;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let cols = 0, rows = 0, dpr = 1;
  let px = -1e4, py = -1e4;  // pointer, in cells

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(innerWidth * dpr);
    canvas.height = Math.ceil(innerHeight * dpr);
    cols = Math.ceil(innerWidth / CELL) + 1;
    rows = Math.ceil(innerHeight / CELL) + 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `${CELL - 4}px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.textBaseline = 'top';
    draw(performance.now() / 1000, !still);
  }

  // Grey levels: the field itself stays dark (up to ~#363636); the wandering
  // highlights lift characters towards white.
  const BASE_LO = 0x14, BASE_HI = 0x36, WHITE = 0xe8, LEVELS = 48;
  const SHADES = Array.from({ length: LEVELS }, (_, i) => {
    const g = Math.round(BASE_LO + (WHITE - BASE_LO) * (i / (LEVELS - 1))).toString(16).padStart(2, '0');
    return `#${g}${g}${g}`;
  });
  const BASE_TOP = (BASE_HI - BASE_LO) / (WHITE - BASE_LO); // field's share of the ramp

  // Wandering highlights: each glides (eased) to a random spot, rests a moment,
  // then picks the next one. Positions are in cells.
  const SPOTS = 3, RADIUS = 9;
  const spots = Array.from({ length: SPOTS }, (_, i) => ({ x: 0, y: 0, fx: 0, fy: 0, tx: 0, ty: 0, t0: -i * 1.7, dur: 1 }));
  const rnd = (a, b) => a + Math.random() * (b - a);
  function moveSpots(t) {
    for (const s of spots) {
      const p = (t - s.t0) / s.dur;
      if (p >= 1.35 || !s.dur) { // arrived and rested: next target
        s.fx = s.x; s.fy = s.y;
        s.tx = rnd(0, cols); s.ty = rnd(0, rows);
        s.t0 = t; s.dur = rnd(2.5, 4.5);
      } else {
        const e = p >= 1 ? 1 : p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2; // ease-in-out
        s.x = s.fx + (s.tx - s.fx) * e;
        s.y = s.fy + (s.ty - s.fy) * e;
      }
    }
  }

  function draw(t, animate = true) {
    if (animate) moveSpots(t);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const n = CHARS.length - 1;
    const forest = typeof AsciiForest !== 'undefined' ? AsciiForest.frame(t, cols, CELL, !animate) : null;
    // Batch by shade: one fillStyle change per shade, not per cell.
    const buckets = SHADES.map(() => []);
    const fieldRows = forest ? forest.top : rows; // keep the field out of the forest band
    for (let y = 0; y < fieldRows; y++) {
      for (let x = 0; x < cols; x++) {
        let v = Math.sin(x * 0.07 + t * 0.35)
          + Math.sin(y * 0.11 - t * 0.27)
          + Math.sin((x + y) * 0.045 + t * 0.18)
          + Math.sin(Math.hypot(x - cols * 0.7, y - rows * 0.35) * 0.12 - t * 0.5);
        v = (v + 4) / 8; // 0..1
        const d = Math.hypot(x - px, (y - py) * 1.6);
        const glow = d < 10 ? (1 - d / 10) * 0.35 : 0;
        const k = Math.max(0, Math.min(1, v * v + glow));
        // Highlight: strongest spot over this cell, soft-edged.
        let h = 0;
        if (animate) for (const s of spots) {
          const ds = Math.hypot(x - s.x, (y - s.y) * 1.6);
          if (ds < RADIUS) h = Math.max(h, (1 - ds / RADIUS) ** 2);
        }
        // Inside a highlight the field shows denser characters, shaded towards white.
        const ci = Math.round(Math.max(k, h * 0.9) * n);
        if (ci === 0) continue;
        const lvl = k * BASE_TOP + h * (1 - k * BASE_TOP);
        const si = Math.min(LEVELS - 1, Math.round(lvl * (LEVELS - 1)));
        buckets[si].push(x, y, ci);
      }
    }
    buckets.forEach((b, si) => {
      if (!b.length) return;
      ctx.fillStyle = SHADES[si];
      for (let i = 0; i < b.length; i += 3) ctx.fillText(CHARS[b[i + 2]], b[i] * CELL, b[i + 1] * CELL);
    });
    if (forest) {
      const byColour = new Map();
      for (const c of forest.cells) (byColour.get(c[3]) || byColour.set(c[3], []).get(c[3])).push(c);
      for (const [colour, list] of byColour) {
        ctx.fillStyle = colour;
        for (const [x, y, ch] of list) ctx.fillText(ch, x * CELL, y * CELL);
      }
    }
  }

  let last = 0;
  function loop(now) {
    if (now - last >= 1000 / FPS) { last = now; draw(now / 1000); }
    requestAnimationFrame(loop);
  }

  addEventListener('resize', resize);
  addEventListener('pointermove', (e) => { px = e.clientX / CELL; py = e.clientY / CELL; }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { px = py = -1e4; });
  resize();
  if (!still) requestAnimationFrame(loop);
})();
