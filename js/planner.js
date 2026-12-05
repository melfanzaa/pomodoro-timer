/* Break planner — the "coach" that picks which stretches fill a break.
 *
 * Local and rule-based (no network, no model). It:
 *   - fits the number of stretches to the break length (~75 s each, 1–6)
 *   - covers different body areas before repeating one
 *   - avoids what you did last break, and what you've done most lately
 *   - after long focus blocks, opens with neck/back (the parts sitting hurts most)
 *   - ends on legs when it can, to get blood moving before you sit again
 *   - adds a little randomness so two breaks rarely look the same
 * and returns a one-line note explaining the plan.
 *
 * planBreak() is the only entry point. When the app is served by server.mjs,
 * app.js asks Claude for a plan of the same shape ({items:[{stretch, dur}], note})
 * and swaps it in; this local plan is what shows first and the fallback.
 */
function planBreak(breakMin, { history = [], focusMin = 25, rand = Math.random } = {}) {
  const total = breakMin * 60;
  const n = Math.max(1, Math.min(6, Math.round(total / 75)));
  const slot = total / n;

  const last = new Set(history[history.length - 1] || []);
  const recentCount = {};
  for (const ids of history.slice(-3)) for (const id of ids) recentCount[id] = (recentCount[id] || 0) + 1;

  const chosen = [];
  const areas = new Set();
  const longSit = focusMin >= 45;

  for (let k = 0; k < n; k++) {
    let best = null, bestScore = -Infinity;
    for (const s of STRETCHES) {
      if (chosen.includes(s)) continue;
      let score = rand() * 1.5;
      if (!areas.has(s.area)) score += 3;
      if (last.has(s.id)) score -= 4;
      score -= 1.5 * (recentCount[s.id] || 0);
      if (k === 0 && longSit && (s.area === 'Neck' || s.area === 'Back')) score += 2.5;
      if (k === n - 1 && n > 1 && s.area === 'Legs') score += 2;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    chosen.push(best);
    areas.add(best.area);
  }

  // Explain the plan in plain words.
  const notes = [];
  if (longSit && n > 1 && (chosen[0].area === 'Neck' || chosen[0].area === 'Back')) {
    notes.push(`Opens with ${chosen[0].area.toLowerCase()}: you'll have sat for ${fmtShort(focusMin * 60)}`);
  }
  const avoided = [...last].filter(id => !chosen.some(s => s.id === id));
  if (avoided.length) {
    const names = avoided.map(id => STRETCHES.find(s => s.id === id)?.name).filter(Boolean);
    notes.push(`skips ${names.slice(0, 2).join(' and ').toLowerCase()} from last break`);
  }
  if (n > 1 && chosen[n - 1].area === 'Legs') notes.push('ends on legs to get you moving');
  notes.push(`${n} × ${fmtShort(slot)}`);
  const note = notes.join(' · ').replace(/^./, c => c.toUpperCase());

  return { items: chosen.map(s => ({ stretch: s, dur: slot })), note, slot };
}

function fmtShort(sec) {
  sec = Math.round(sec);
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? (s ? `${m}m ${s}s` : `${m} min`) : `${s}s`;
}
