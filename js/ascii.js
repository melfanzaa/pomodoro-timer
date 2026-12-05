/* ASCII background: a slow, dim field of characters drifting behind the app,
 * like a terminal idling. Drawn on one fixed canvas at ~12 fps.
 *
 * - Plasma from a few moving sine waves, mapped to " .·:-=+*#".
 * - Near the pointer the field brightens a little, so it feels alive.
 * - Very low contrast: text on top always reads first.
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
    draw(performance.now() / 1000);
  }

  // Grey levels for the characters; brightest stays well under the dim text colour.
  const SHADES = ['#141414', '#171717', '#1b1b1b', '#1f1f1f', '#242424', '#2a2a2a', '#303030', '#363636'];

  function draw(t) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const n = CHARS.length - 1;
    // Batch by shade: one fillStyle change per shade, not per cell.
    const buckets = SHADES.map(() => []);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let v = Math.sin(x * 0.07 + t * 0.35)
          + Math.sin(y * 0.11 - t * 0.27)
          + Math.sin((x + y) * 0.045 + t * 0.18)
          + Math.sin(Math.hypot(x - cols * 0.7, y - rows * 0.35) * 0.12 - t * 0.5);
        v = (v + 4) / 8; // 0..1
        const d = Math.hypot(x - px, (y - py) * 1.6);
        const glow = d < 10 ? (1 - d / 10) * 0.35 : 0;
        const k = Math.max(0, Math.min(1, v * v + glow));
        const ci = Math.round(k * n);
        if (ci === 0) continue;
        const si = Math.min(SHADES.length - 1, Math.round(k * (SHADES.length - 1)));
        buckets[si].push(x, y, ci);
      }
    }
    buckets.forEach((b, si) => {
      if (!b.length) return;
      ctx.fillStyle = SHADES[si];
      for (let i = 0; i < b.length; i += 3) ctx.fillText(CHARS[b[i + 2]], b[i] * CELL, b[i + 1] * CELL);
    });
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
