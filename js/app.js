/* App flow: setup -> focus -> break -> (start focus) -> focus -> ...
 *
 * Time runs on a virtual clock that only advances while not paused.
 * ?speed=N in the URL speeds the timers up (for testing); the coach always
 * animates in real time.
 */
const $ = (id) => document.getElementById(id);
const SPEED = Math.max(1, Number(new URLSearchParams(location.search).get('speed')) || 1);
if (SPEED > 1) {
  const f = document.getElementById('speedFlag');
  f.innerHTML = `<span class="hide-narrow">Test speed&nbsp;</span>${SPEED}×`;
  f.hidden = false;
}

const RHYTHMS = {
  '25-5': { focus: 25, brk: 5, name: 'Classic' },
  '50-10': { focus: 50, brk: 10, name: 'Deep work' },
  '90-20': { focus: 90, brk: 20, name: 'Flow' },
};

/* ---------- Storage ---------- */
const KEY = 'pomo.v1';
const store = (() => {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { d = {}; }
  d.history ||= [];
  d.days ||= {};
  return d;
})();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* private mode */ } };
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- Helpers ---------- */
const pad = (n) => String(n).padStart(2, '0');
const mmss = (sec) => { sec = Math.max(0, Math.ceil(sec)); return `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`; };
const mss = (sec) => { sec = Math.max(0, Math.ceil(sec)); return `${Math.floor(sec / 60)}:${pad(sec % 60)}`; };
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };

let audio = null;
function beep(notes = [660, 880]) {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    notes.forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain();
      const t = audio.currentTime + i * 0.16;
      o.type = 'square'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(g).connect(audio.destination);
      o.start(t); o.stop(t + 0.13);
    });
  } catch { /* no audio */ }
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not allowed */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.screen !== 'setup') keepAwake(true);
});

/* ---------- State ---------- */
const S = {
  screen: 'setup',
  focusMin: 25, breakMin: 5, rhythmId: '25-5',
  session: 0,
  vt: 0,               // virtual seconds (paused time excluded, speed applied)
  phaseStart: 0, phaseLen: 0,
  paused: false,
  plan: null, skip: 0,  // skip = seconds jumped ahead in the stretch plan
  planReq: 0,           // id of the latest Claude plan request; stale replies are dropped
  coach: null, coachIdx: -1, ct: 0, done: false,
};

/* ---------- Top bar + footer ---------- */
function setBar(mode, a, b) {
  setText($('mode'), mode);
  setText($('cellAk'), a[0]); setText($('cellAv'), a[1]);
  setText($('cellBk'), b[0]); setText($('cellBv'), b[1]);
}
function setFooter(hint, keys) {
  setText($('hint'), hint);
  $('keys').innerHTML = keys.map(([k, t]) => `<span><kbd>${k}</kbd> ${t}</span>`).join('');
}
function show(screen) {
  S.screen = screen;
  for (const id of ['setup', 'focus', 'break']) $(id).hidden = id !== screen;
}

/* ---------- 01 Setup ---------- */
function suggestion() {
  if (store.rhythm) {
    const r = store.rhythm;
    const label = r.id === 'custom'
      ? `${r.focus} / ${r.brk}${r.unit === 'sec' ? ' sec' : ''}`
      : `${r.focus} / ${r.brk} ${RHYTHMS[r.id].name.toLowerCase()}`;
    return { id: r.id, why: `you used ${label} last time` };
  }
  const h = new Date().getHours();
  if (h >= 6 && h < 12) return { id: '50-10', why: 'mornings suit longer blocks while you are fresh' };
  if (h >= 12 && h < 17) return { id: '25-5', why: 'short blocks beat the after-lunch slump' };
  return { id: '25-5', why: 'later in the day, keep blocks short' };
}

// Custom lengths can be typed in minutes (real use) or seconds (to try the app out).
const UNITS = {
  min: { mul: 60, focus: [5, 180], brk: [1, 60], word: 'minutes', short: 'min' },
  sec: { mul: 1, focus: [10, 3600], brk: [10, 3600], word: 'seconds', short: 'sec' },
};
let unit = 'min';
function setUnit(u) {
  unit = u;
  const U = UNITS[u];
  document.querySelectorAll('.unit').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.unit === u)));
  document.querySelectorAll('.unit-label').forEach(s => setText(s, U.short));
  setText($('unitHint'), `focus ${U.focus[0]}–${U.focus[1]} · break ${U.brk[0]}–${U.brk[1]}`);
  for (const [id, [lo, hi]] of [['cFocus', U.focus], ['cBreak', U.brk]]) { $(id).min = lo; $(id).max = hi; }
}

function readRhythm() {
  const id = document.querySelector('input[name="rhythm"]:checked')?.value || '25-5';
  if (id !== 'custom') {
    const R = RHYTHMS[id];
    return { id, focus: R.focus, brk: R.brk, unit: 'min', focusSec: R.focus * 60, brkSec: R.brk * 60, ok: true };
  }
  const U = UNITS[unit];
  const f = Number($('cFocus').value), b = Number($('cBreak').value);
  const inRange = (v, [lo, hi]) => Number.isInteger(v) && v >= lo && v <= hi;
  const fOk = inRange(f, U.focus), bOk = inRange(b, U.brk);
  $('cFocus').setAttribute('aria-invalid', String(!fOk));
  $('cBreak').setAttribute('aria-invalid', String(!bOk));
  const msg = !fOk ? `Focus must be a whole number from ${U.focus[0]} to ${U.focus[1]} ${U.word}.`
    : !bOk ? `Break must be a whole number from ${U.brk[0]} to ${U.brk[1]} ${U.word}.` : '';
  setText($('customError'), msg);
  return { id, focus: f, brk: b, unit, focusSec: f * U.mul, brkSec: b * U.mul, fOk, ok: fOk && bOk };
}

function updatePreview() {
  const r = readRhythm();
  if (r.id !== 'custom') { setText($('customError'), ''); $('cFocus').removeAttribute('aria-invalid'); $('cBreak').removeAttribute('aria-invalid'); }
  if (!r.ok) { setText($('planPreview'), ''); return; }
  const n = Math.max(1, Math.min(6, Math.round(r.brkSec / 75)));
  setText($('planPreview'), `Every ${fmtShort(r.brkSec)} break: the coach plans ${n} stretch${n > 1 ? 'es' : ''}, different each time.`);
  setText($('cellBv'), `${r.focus}/${r.brk}${r.unit === 'sec' ? 's' : ''}`);
}

function enterSetup() {
  show('setup');
  keepAwake(false);
  S.paused = false;
  const sug = suggestion();
  document.querySelectorAll('.tag').forEach(t => { t.hidden = t.dataset.tag !== sug.id; });
  $('suggestNote').innerHTML = `Suggested: ${sug.id === 'custom' ? 'custom' : sug.id.replace('-', ' / ')} <span>— ${sug.why}.</span>`;
  setUnit(store.rhythm?.id === 'custom' && store.rhythm.unit === 'sec' ? 'sec' : 'min');
  if (store.rhythm?.id === 'custom') { $('cFocus').value = store.rhythm.focus; $('cBreak').value = store.rhythm.brk; }
  const radio = document.querySelector(`input[name="rhythm"][value="${sug.id}"]`);
  if (radio) radio.checked = true;
  setBar('Pomodoro · Setup', ['Sessions today', pad(store.days[today()] || 0)], ['Rhythm', '—']);
  setFooter('Phone stays in your pocket. The coach plans every break.', [['↵', 'Start focus']]);
  document.title = 'Pomodoro';
  updatePreview();
}

$('setupForm').addEventListener('change', updatePreview);
$('setupForm').addEventListener('input', updatePreview);
document.querySelectorAll('.unit').forEach(b => b.addEventListener('click', () => {
  document.querySelector('input[value="custom"]').checked = true;
  const to = b.dataset.unit;
  if (to !== unit) {
    // Convert what's typed, so 5 min becomes 300 sec rather than an error.
    const from = UNITS[unit], T = UNITS[to];
    for (const [id, range] of [['cFocus', T.focus], ['cBreak', T.brk]]) {
      const v = Number($(id).value);
      if (Number.isFinite(v) && v > 0) {
        $(id).value = Math.min(range[1], Math.max(range[0], Math.round(v * from.mul / T.mul)));
      }
    }
  }
  setUnit(to);
  updatePreview();
}));
for (const id of ['cFocus', 'cBreak']) {
  $(id).addEventListener('focus', () => { document.querySelector('input[value="custom"]').checked = true; updatePreview(); });
}
$('setupForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const r = readRhythm();
  if (!r.ok) { (r.fOk ? $('cBreak') : $('cFocus')).focus(); return; }
  // Lengths are kept in minutes internally; seconds become fractions of a minute.
  S.rhythmId = r.id; S.focusMin = r.focusSec / 60; S.breakMin = r.brkSec / 60; S.session = 0;
  store.rhythm = { id: r.id, focus: r.focus, brk: r.brk, unit: r.unit }; save();
  startFocus();
});

/* ---------- Break plan: local first, Claude when the server is there ---------- */
// Items can have different lengths, so keep cumulative end times for lookups.
function withEnds(plan) {
  let acc = 0;
  plan.ends = plan.items.map(i => (acc += i.dur));
  return plan;
}

const SOURCE_TEXT = {
  pending: 'asking Claude…',
  claude: 'planned by Claude',
  local: 'planned locally',
};
function showPlan() {
  const p = S.plan;
  setText($('fNextLabel'), `Next break · ${fmtShort(S.breakMin * 60)} · ${SOURCE_TEXT[p.source]}`);
  setText($('fNext'), p.items.map(i => i.stretch.name).join('  →  '));
  setText($('fWhy'), p.source === 'local' && p.offline ? `${p.note} · ${p.offline}` : p.note);
}

// Served by server.mjs: ask Claude for the plan. From file:// there is no server: stay local.
async function requestClaudePlan() {
  if (!/^https?:$/.test(location.protocol)) return;
  const req = ++S.planReq;
  S.plan.source = 'pending';
  showPlan();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  let reason = 'Claude not reachable';
  try {
    const d = new Date();
    const res = await fetch('api/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        breakMin: S.breakMin,
        focusMin: S.focusMin,
        history: store.history,
        session: S.session,
        localTime: `${d.toLocaleDateString('en', { weekday: 'long' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { reason = res.status === 503 ? 'Claude not connected' : 'Claude plan failed'; throw new Error(body.error || res.status); }
    const items = (body.items || [])
      .map(it => ({ stretch: STRETCHES.find(s => s.id === it.id), dur: Number(it.seconds) }))
      .filter(it => it.stretch && it.dur > 0);
    if (!items.length) throw new Error('empty plan');
    // Only swap if this focus block is still running: never change a break under someone's feet.
    if (req !== S.planReq || S.screen !== 'focus') return;
    S.plan = withEnds({ items, note: body.note || '', source: 'claude' });
  } catch (err) {
    if (err.name === 'AbortError') reason = 'Claude took too long';
    console.info('[plan] using local plan:', err.message || err);
    if (req !== S.planReq || S.screen !== 'focus') return;
    S.plan.source = 'local';
    S.plan.offline = reason;
  } finally {
    clearTimeout(timer);
  }
  showPlan();
}

/* ---------- 02 Focus ---------- */
function startFocus() {
  S.session++;
  S.phaseStart = S.vt; S.phaseLen = S.focusMin * 60; S.paused = false;
  S.plan = withEnds({ ...planBreak(S.breakMin, { history: store.history, focusMin: S.focusMin }), source: 'local' });
  unmountCoach();
  show('focus');
  $('focus').classList.remove('paused');
  setText($('fPause').firstChild, 'Pause ');
  setText($('fLabel'), `Focus · Session ${pad(S.session)} · ${fmtShort(S.focusMin * 60)}`);
  showPlan();
  requestClaudePlan();
  setBar('Focus', ['Session', pad(S.session)], ['Length', mmss(S.phaseLen)]);
  setFooter('Heads down. The coach will call you when it is time to move.', [['Space', 'Pause'], ['B', 'Break now']]);
  keepAwake(true);
  beep([523, 659]);
}

function renderFocus() {
  const left = S.phaseLen - (S.vt - S.phaseStart);
  if (left <= 0) return startBreak();
  const t = mmss(left);
  setText($('fCountdown'), t);
  $('fProgress').style.transform = `scaleX(${left / S.phaseLen})`;
  document.title = `${t} · Focus${S.paused ? ' (paused)' : ''}`;
}

/* ---------- 03 Break ---------- */
function startBreak() {
  S.planReq++; // a Claude reply arriving now is too late for this break
  if (S.plan.source === 'pending') S.plan.source = 'local';
  S.phaseStart = S.vt; S.phaseLen = S.breakMin * 60; S.paused = false; S.done = false; S.skip = 0;
  store.history.push(S.plan.items.map(i => i.stretch.id));
  store.history = store.history.slice(-10);
  store.days[today()] = (store.days[today()] || 0) + 1;
  save();
  show('break');
  $('bControls').hidden = false; $('bDoneControls').hidden = true;
  setText($('bPause').firstChild, 'Pause ');
  setText($('bTimerLabel'), 'Back to work in');
  setText($('bWhy'), `${S.plan.source === 'claude' ? 'Planned by Claude' : 'Planned locally'} · ${S.plan.note}`);
  $('bPlan').innerHTML = S.plan.items.map(i => `<li>${i.stretch.name}</li>`).join('');
  setFooter('Phone down. Eyes here.', [['Space', 'Pause'], ['N', 'Next stretch']]);
  S.coachIdx = -1;
  beep([880, 660, 880]);
}

function mountCoach(stretch) {
  unmountCoach();
  S.coach = createCoach(stretch);
  S.ct = 0;
  $('stage').appendChild(S.coach.svg);
  setText($('bName'), stretch.name);
  setText($('bHow'), stretch.how);
}
function unmountCoach() { $('stage').innerHTML = ''; S.coach = null; }

function stretchIndex() {
  const elapsed = S.vt - S.phaseStart + S.skip;
  const i = S.plan.ends.findIndex(end => elapsed < end);
  return i === -1 ? S.plan.items.length - 1 : i;
}

function renderBreak(dtReal) {
  const elapsed = S.vt - S.phaseStart;
  const left = S.phaseLen - elapsed;
  const n = S.plan.items.length;

  if (left <= 0 && !S.done) finishBreak();

  if (!S.done) {
    const i = stretchIndex();
    if (i !== S.coachIdx) {
      S.coachIdx = i;
      const st = S.plan.items[i].stretch;
      mountCoach(st);
      setText($('bLabel'), `Stretch ${i + 1} of ${n} · ${st.area}`);
      setBar('Break · Stand up', ['Stretch', `${pad(i + 1)}/${pad(n)}`], ['Length', mmss(S.phaseLen)]);
      [...$('bPlan').children].forEach((li, k) => { li.className = k < i ? 'done' : k === i ? 'now' : ''; });
      $('bNext').disabled = i >= n - 1;
      if (i > 0) beep([784]);
    }
    const sLeft = S.plan.ends[i] - (elapsed + S.skip);
    setText($('bStretchLeft'), mss(Math.min(sLeft, left)));
    const t = mmss(left);
    setText($('bCountdown'), t);
    $('bProgress').style.transform = `scaleX(${Math.max(0, left / S.phaseLen)})`;
    document.title = `${t} · Break${S.paused ? ' (paused)' : ''}`;
  }

  if (S.coach) {
    if (!S.paused) S.ct += dtReal;
    const st = S.coach.update(S.ct);
    setText($('bCue'), S.paused ? 'Paused' : st.cue);
    if (!S.done) setText($('bRep'), `Rep ${st.rep}`);
  }
}

function finishBreak() {
  S.done = true;
  mountCoach(WAVE);
  setText($('bLabel'), `Break done · ${S.plan.items.length} stretch${S.plan.items.length > 1 ? 'es' : ''}`);
  setText($('bTimerLabel'), 'Break over');
  setText($('bCountdown'), '00:00');
  $('bProgress').style.transform = 'scaleX(0)';
  setText($('bStretchLeft'), '0:00');
  setText($('bRep'), 'Done');
  [...$('bPlan').children].forEach(li => { li.className = 'done'; });
  $('bControls').hidden = true; $('bDoneControls').hidden = false;
  setBar('Break over', ['Session', pad(S.session)], ['Next focus', mmss(S.focusMin * 60)]);
  setFooter('Back at your desk? Start when you are ready.', [['↵', 'Start focus']]);
  document.title = 'Break over · Pomodoro';
  beep([523, 659, 784]);
  $('bStart').focus({ preventScroll: true });
}

/* ---------- Controls ---------- */
function togglePause() {
  if (S.screen === 'setup' || (S.screen === 'break' && S.done)) return;
  S.paused = !S.paused;
  const btn = S.screen === 'focus' ? $('fPause') : $('bPause');
  setText(btn.firstChild, S.paused ? 'Resume ' : 'Pause ');
  $('focus').classList.toggle('paused', S.paused && S.screen === 'focus');
}
function nextStretch() {
  if (S.screen !== 'break' || S.done) return;
  const i = stretchIndex();
  if (i >= S.plan.items.length - 1) return;
  const elapsed = S.vt - S.phaseStart + S.skip;
  S.skip += S.plan.ends[i] - elapsed;
}

$('fPause').addEventListener('click', togglePause);
$('fBreak').addEventListener('click', () => startBreak());
$('fEnd').addEventListener('click', enterSetup);
$('bPause').addEventListener('click', togglePause);
$('bNext').addEventListener('click', nextStretch);
$('bEnd').addEventListener('click', finishBreak);
$('bStart').addEventListener('click', startFocus);
$('bQuit').addEventListener('click', enterSetup);

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === ' ' && !typing && e.target.tagName !== 'BUTTON') { e.preventDefault(); togglePause(); }
  else if (typing) return;
  else if ((e.key === 'b' || e.key === 'B') && S.screen === 'focus') startBreak();
  else if ((e.key === 'n' || e.key === 'N') && S.screen === 'break') nextStretch();
  else if (e.key === 'Enter' && S.screen === 'break' && S.done && e.target.tagName !== 'BUTTON') startFocus();
});

/* ---------- Loop ----------
 * The clock follows real elapsed time, so a timer keeps running while the tab
 * is in the background (browsers stop requestAnimationFrame there). A 1 s
 * interval keeps the phases moving while hidden: focus still ends, the break
 * still starts and beeps, and the tab title shows the countdown. */
let last = performance.now();
function tick(now) {
  const dt = Math.max(0, (now - last) / 1000);
  last = now;
  if (S.screen !== 'setup' && !S.paused) S.vt += dt * SPEED;
  if (S.screen === 'focus') renderFocus();
  else if (S.screen === 'break') renderBreak(Math.min(0.25, dt)); // animation never jumps
}
function loop(now) {
  tick(now);
  requestAnimationFrame(loop);
}
setInterval(() => { if (document.hidden) tick(performance.now()); }, 1000);

function tickClock() {
  const d = new Date();
  setText($('clock'), `${pad(d.getHours())}:${pad(d.getMinutes())}`);
}
tickClock();
setInterval(tickClock, 1000);

enterSetup();
requestAnimationFrame(loop);
