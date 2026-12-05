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
  stand: null,          // stand check: null (off) | 'loading' | 'seated' | 'standing' | 'error:<reason>'
  standGraceUntil: 0,   // real-time ms: no holding until this, so there's time to get up
  holding: false,       // break clock held because you're still seated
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
  document.body.dataset.screen = screen; // lets the ASCII background dim on breaks
}

/* ---------- 01 Setup ---------- */
// Saved custom rhythm in seconds; older saves held whole minutes (or a unit).
function customSecs(r) {
  if (r.focusSec) return [r.focusSec, r.brkSec];
  const mul = r.unit === 'sec' ? 1 : 60;
  return [r.focus * mul, r.brk * mul];
}

function suggestion() {
  if (store.rhythm) {
    const r = store.rhythm;
    const label = r.id === 'custom'
      ? `${clock(customSecs(r)[0])} / ${clock(customSecs(r)[1])}`
      : `${r.focus} / ${r.brk} ${RHYTHMS[r.id].name.toLowerCase()}`;
    return { id: r.id, why: `you used ${label} last time` };
  }
  const h = new Date().getHours();
  if (h >= 6 && h < 12) return { id: '50-10', why: 'mornings suit longer blocks while you are fresh' };
  if (h >= 12 && h < 17) return { id: '25-5', why: 'short blocks beat the after-lunch slump' };
  return { id: '25-5', why: 'later in the day, keep blocks short' };
}

// Custom lengths are typed as mm:ss, the same format as the countdown:
// 05:00 is five minutes, 00:30 is thirty seconds. Phones' number pads often
// have no colon, so "." works too, and digits alone are read like a clock
// face: "5" or "25" are minutes, "500" is 05:00, "0030" is 00:30.
const LIMITS = { focus: [10, 180 * 60], brk: [10, 60 * 60] };
const clock = (sec) => `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`;
function parseClock(str) {
  const t = String(str).trim();
  let m, s;
  if (/^\d{1,3}[:.]\d{1,2}$/.test(t)) [m, s] = t.split(/[:.]/).map(Number);
  else if (/^\d{1,2}$/.test(t)) [m, s] = [Number(t), 0];
  else if (/^\d{3,5}$/.test(t)) [m, s] = [Number(t.slice(0, -2)), Number(t.slice(-2))];
  else return NaN;
  return s < 60 ? m * 60 + s : NaN;
}

function readRhythm() {
  const id = document.querySelector('input[name="rhythm"]:checked')?.value || '25-5';
  if (id !== 'custom') {
    const R = RHYTHMS[id];
    return { id, focusSec: R.focus * 60, brkSec: R.brk * 60, ok: true };
  }
  const f = parseClock($('cFocus').value), b = parseClock($('cBreak').value);
  const inRange = (v, [lo, hi]) => v >= lo && v <= hi; // NaN fails both
  const fOk = inRange(f, LIMITS.focus), bOk = inRange(b, LIMITS.brk);
  $('cFocus').setAttribute('aria-invalid', String(!fOk));
  $('cBreak').setAttribute('aria-invalid', String(!bOk));
  const msg = !fOk ? `Focus must be mm:ss between ${clock(LIMITS.focus[0])} and ${clock(LIMITS.focus[1])}.`
    : !bOk ? `Break must be mm:ss between ${clock(LIMITS.brk[0])} and ${clock(LIMITS.brk[1])}.` : '';
  setText($('customError'), msg);
  return { id, focusSec: f, brkSec: b, fOk, ok: fOk && bOk };
}

function updatePreview() {
  syncCards();
  const r = readRhythm();
  if (r.id !== 'custom') { setText($('customError'), ''); $('cFocus').removeAttribute('aria-invalid'); $('cBreak').removeAttribute('aria-invalid'); }
  if (!r.ok) { setText($('planPreview'), ''); return; }
  const n = Math.max(1, Math.min(6, Math.round(r.brkSec / 75)));
  setText($('planPreview'), `Every ${fmtShort(r.brkSec)} break: the coach plans ${n} stretch${n > 1 ? 'es' : ''}, different each time.`);
  setText($('cellBv'), r.id === 'custom' ? `${clock(r.focusSec)}/${clock(r.brkSec)}` : r.id.replace('-', '/'));
}

function enterSetup() {
  show('setup');
  keepAwake(false);
  S.paused = false;
  const sug = suggestion();
  document.querySelectorAll('.tag').forEach(t => { t.hidden = t.dataset.tag !== sug.id; });
  $('suggestNote').innerHTML = `Suggested: ${sug.id === 'custom' ? 'custom' : sug.id.replace('-', ' / ')} <span>— ${sug.why}.</span>`;
  if (store.rhythm?.id === 'custom') {
    const [f, b] = customSecs(store.rhythm);
    $('cFocus').value = clock(f); $('cBreak').value = clock(b);
  }
  const radio = document.querySelector(`input[name="rhythm"][value="${sug.id}"]`);
  if (radio) radio.checked = true;
  requestAnimationFrame(() => { markScrolls(); cardsEl.scrollLeft = 0; revealCard(cardIndex(), false); });
  setBar('Pomodoro / Setup', ['Sessions today', pad(store.days[today()] || 0)], ['Rhythm', '—']);
  standBox.checked = !!store.standCheck && !standBox.disabled;
  setText($('standError'), '');
  stopStandCheck();
  $('camTest').hidden = !standBox.checked;
  setText($('camTestText'), 'Camera off. Test it any time to see what the check sees.');
  setFooter('Phone stays in your pocket. The coach plans every break.', [['↵', 'Start focus']]);
  document.title = 'Pomodoro';
  updatePreview();
}

/* ---------- Rhythm cards: swipe / drag / arrows ----------
 * The cards sit in a row aligned with the title; when they don't all fit,
 * the row scrolls sideways (swipe, trackpad, mouse drag) to browse. Choosing
 * is explicit: click / tap a card, or ← → (buttons or keys) to step through,
 * which also scrolls the chosen card into view. */
const cardsEl = $('cards');
const cards = [...cardsEl.querySelectorAll('.rcard')];
const cardIndex = () => Math.max(0, cards.findIndex(c => c.querySelector('input[name="rhythm"]').checked));

// Scroll the strip just enough to show card i in full (no-op if it already is).
// Measured from the rendered boxes, honouring the strip's inset on both sides.
function revealCard(i, smooth = true) {
  const c = cards[i];
  if (!c) return;
  const s = cardsEl.getBoundingClientRect(), r = c.getBoundingClientRect();
  const inset = parseFloat(getComputedStyle(cardsEl).scrollPaddingLeft) || 0;
  const lo = s.left + inset, hi = s.right - inset;
  let d = 0;
  if (r.left < lo) d = r.left - lo;
  else if (r.right > hi) d = Math.min(r.right - hi, r.left - lo); // keep its left edge in view
  if (Math.abs(d) < 1) return;
  cardsEl.scrollTo({ left: cardsEl.scrollLeft + d, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
}
// Grab cursor and ← → buttons only when there is something to scroll to
// (← → keys keep working either way).
function markScrolls() {
  const scrolls = cardsEl.scrollWidth > cardsEl.clientWidth + 1;
  cardsEl.classList.toggle('scrolls', scrolls);
  document.querySelector('.cards-nav').hidden = !scrolls;
}
addEventListener('resize', markScrolls);
function selectCard(i, { scroll = true } = {}) {
  i = Math.max(0, Math.min(cards.length - 1, i));
  const radio = cards[i].querySelector('input[name="rhythm"]');
  if (!radio.checked) { radio.checked = true; updatePreview(); }
  if (scroll) revealCard(i);
}
// Focus : break as 24 block characters: grey for focus, orange for break.
function ratioBar(fSec, bSec) {
  const W = 24;
  const nb = Math.max(1, Math.min(W - 1, Math.round(W * bSec / (fSec + bSec))));
  return `<b>${'█'.repeat(W - nb)}</b><em>${'█'.repeat(nb)}</em>`;
}
function syncCards() {
  const i = cardIndex();
  $('prevCard').disabled = i === 0;
  $('nextCard').disabled = i === cards.length - 1;
  setText($('cFocusView'), $('cFocus').value);
  setText($('cBreakView'), $('cBreak').value);
  cards.forEach((c) => {
    const bar = c.querySelector('.rc-ratio');
    let f = Number(bar.dataset.f) * 60, b = Number(bar.dataset.b) * 60;
    if (c.querySelector('#cFocus')) {
      const pf = parseClock($('cFocus').value), pb = parseClock($('cBreak').value);
      if (pf > 0 && pb > 0) { f = pf; b = pb; }
    }
    const html = ratioBar(f, b);
    if (bar.innerHTML !== html) bar.innerHTML = html;
  });
}

// Mouse drag (touch and trackpads scroll natively).
let drag = null;
cardsEl.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || !cardsEl.classList.contains('scrolls')) return;
  drag = { x: e.clientX, left: cardsEl.scrollLeft, moved: false };
});
addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  if (!drag.moved && Math.abs(dx) > 5) { drag.moved = true; cardsEl.classList.add('dragging'); }
  if (drag.moved) cardsEl.scrollLeft = drag.left - dx;
});
addEventListener('pointerup', () => {
  if (!drag) return;
  const moved = drag.moved;
  drag = null;
  if (!moved) return;
  cardsEl.classList.remove('dragging');
  // A drag ends with a click on the card under the pointer: ignore that one.
  const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
  cardsEl.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => cardsEl.removeEventListener('click', swallow, { capture: true })); // drag ended off the strip: no click follows
});

// Clicking a card (or arrow keys inside the radio group) selects it: make sure it's in view.
cardsEl.addEventListener('change', (e) => {
  if (e.target.name === 'rhythm') revealCard(cardIndex());
});
$('prevCard').addEventListener('click', () => selectCard(cardIndex() - 1));
$('nextCard').addEventListener('click', () => selectCard(cardIndex() + 1));

$('setupForm').addEventListener('change', updatePreview);
$('setupForm').addEventListener('input', updatePreview);
/* ---------- Custom rhythm modal ----------
 * The Custom card shows its lengths; clicking it opens a small terminal
 * window to type them as mm:ss. Saved values go into the hidden #cFocus /
 * #cBreak fields that readRhythm() reads. */
const modal = $('customModal');
const customCard = $('cFocus').closest('.rcard');
function openCustom() {
  if (modal.open) return;
  document.querySelector('input[name="rhythm"][value="custom"]').checked = true;
  updatePreview();
  revealCard(cardIndex());
  $('mFocus').value = $('cFocus').value; $('mBreak').value = $('cBreak').value;
  for (const id of ['mFocus', 'mBreak']) $(id).removeAttribute('aria-invalid');
  setText($('mError'), '');
  modal.showModal();
  $('mFocus').select();
}
const closeCustom = () => modal.close();
customCard.addEventListener('click', (e) => {
  if (e.target.matches('input')) return; // the label's follow-up click on its radio
  openCustom();
});
customCard.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.name === 'rhythm') { e.preventDefault(); openCustom(); }
});
$('cmClose').addEventListener('click', closeCustom);
$('cmCancel').addEventListener('click', closeCustom);
modal.addEventListener('click', (e) => { if (e.target === modal) closeCustom(); }); // backdrop
for (const id of ['mFocus', 'mBreak']) {
  $(id).addEventListener('input', () => { $(id).removeAttribute('aria-invalid'); setText($('mError'), ''); });
  // Tidy what was typed into mm:ss once the field is left ("5" -> 05:00).
  $(id).addEventListener('blur', () => { const v = parseClock($(id).value); if (v > 0) $(id).value = clock(v); });
}
$('customForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = parseClock($('mFocus').value), b = parseClock($('mBreak').value);
  const inRange = (v, [lo, hi]) => v >= lo && v <= hi;
  const fOk = inRange(f, LIMITS.focus), bOk = inRange(b, LIMITS.brk);
  $('mFocus').setAttribute('aria-invalid', String(!fOk));
  $('mBreak').setAttribute('aria-invalid', String(!bOk));
  if (!fOk || !bOk) {
    setText($('mError'), !fOk ? `Focus must be mm:ss between ${clock(LIMITS.focus[0])} and ${clock(LIMITS.focus[1])}.`
      : `Break must be mm:ss between ${clock(LIMITS.brk[0])} and ${clock(LIMITS.brk[1])}.`);
    (fOk ? $('mBreak') : $('mFocus')).focus();
    return;
  }
  $('cFocus').value = clock(f); $('cBreak').value = clock(b);
  modal.close();
  updatePreview();
});
$('setupForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const r = readRhythm();
  if (!r.ok) { openCustom(); return; }
  // Lengths are kept in minutes internally; seconds become fractions of a minute.
  S.rhythmId = r.id; S.focusMin = r.focusSec / 60; S.breakMin = r.brkSec / 60; S.session = 0;
  store.rhythm = r.id === 'custom'
    ? { id: r.id, focusSec: r.focusSec, brkSec: r.brkSec }
    : { id: r.id, focus: RHYTHMS[r.id].focus, brk: RHYTHMS[r.id].brk };
  save();
  startFocus();
});

/* ---------- Stand-up check toggle ---------- */
const standBox = $('standCheck');
if (!StandCheck.supported()) {
  standBox.disabled = true;
  setText($('standDesc'), StandCheck.explain({ code: 'unsupported' }).long);
}
standBox.addEventListener('change', async () => {
  setText($('standError'), '');
  if (!standBox.checked) { store.standCheck = false; save(); stopCamTest(); $('camTest').hidden = true; return; }
  try {
    await StandCheck.prime(); // permission prompt now, from the click
    store.standCheck = true;
    $('camTest').hidden = false;
    startCamTest(); // show what the check sees right away
  } catch (err) {
    standBox.checked = false;
    store.standCheck = false;
    console.info('[stand check]', err);
    setText($('standError'), StandCheck.explain(err).long);
  }
  save();
});

/* Camera test on the setup screen: live view with the face box and what the
 * check would decide, so you can see it works before a break. */
let camTesting = false;
function startCamTest() {
  camTesting = true;
  setText($('camTestBtn'), 'Stop camera test');
  setText($('camTestText'), 'Starting camera…');
  showCam(true);
  StandCheck.start($('camVideo'), (state) => {
    camState(state);
    const p = $('camTestText');
    if (state === 'loading') p.innerHTML = 'Starting camera and face detector…';
    else if (state === 'seated') p.innerHTML = '<b>Face seen: this counts as sitting.</b> During a break the timer waits until you stand up and step back.';
    else if (state === 'standing') p.innerHTML = '<b>No face close by: this counts as standing.</b> Sit in front of the screen to check that it sees you.';
    else {
      // Keep the corner view up, showing why, instead of vanishing.
      p.textContent = `Camera off · ${state.slice(6)}. Click Test camera to try again.`;
      stopCamTest(true);
      $('camFloat').hidden = false;
      camState(state);
    }
  }, drawFace($('camBox')));
}
function stopCamTest(keepText) {
  if (!camTesting) return;
  camTesting = false;
  StandCheck.stop();
  showCam(false);
  setText($('camTestBtn'), 'Test camera');
  if (!keepText) setText($('camTestText'), 'Camera off. Test it any time to see what the check sees.');
}
$('camTestBtn').addEventListener('click', () => (camTesting ? stopCamTest() : startCamTest()));

/* ---------- Break plan: local first, Claude when the server is there ---------- */
// Items can have different lengths, so keep cumulative end times for lookups.
function withEnds(plan) {
  let acc = 0;
  plan.ends = plan.items.map(i => (acc += i.dur));
  return plan;
}

let noPlanner = false; // set once /api/plan turns out not to exist on this host
const SOURCE_TEXT = {
  pending: 'asking Claude…',
  claude: 'planned by Claude',
  local: 'planned locally',
};
function showPlan() {
  const p = S.plan;
  setText($('fNextLabel'), `Session ${pad(S.session)} / break`);
  setText($('fRcptTime'), new Date().toTimeString().slice(0, 5));
  setText($('fRcptTotal'), mmss(p.items.reduce((a, it) => a + it.dur, 0)));
  setText($('fSource'), SOURCE_TEXT[p.source]);
  // One stretch per row: number, name, length.
  const list = $('fNext');
  list.replaceChildren(...p.items.map((it, i) => {
    const li = document.createElement('li');
    for (const [cls, text] of [['n', pad(i + 1)], ['nm', it.stretch.name], ['d', mmss(it.dur)]]) {
      const s = document.createElement('span'); s.className = cls; s.textContent = text; li.append(s);
    }
    return li;
  }));
  tearReceipt();
  setText($('fWhy'), p.source === 'local' && p.offline ? `${p.note} · ${p.offline}` : p.note);
}

/* Receipt edges: a clean printer cut along the top (small even teeth) and a
 * ragged hand tear along the bottom. Built as a clip-path in px from the
 * receipt's size, with a fixed seed per session so the tear doesn't jitter. */
function tearReceipt() {
  const el = $('receipt');
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!w || !h) return;
  let seed = 977 + S.session * 131;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pts = [];
  for (let x = 0, i = 0; x <= w; x += 6, i++) pts.push(`${Math.min(x, w)}px ${i % 2 ? 0 : 4}px`);
  pts.push(`${w}px ${h - 10}px`);
  for (let x = w; x >= 0; x -= 5 + rand() * 9) pts.push(`${x.toFixed(1)}px ${(h - 1 - rand() * 11).toFixed(1)}px`);
  pts.push(`0px ${h - 6}px`);
  el.style.clipPath = `polygon(${pts.join(', ')})`;
}
addEventListener('resize', () => { if (S.screen === 'focus') tearReceipt(); });

/* The receipt can be picked up and moved around (mouse / pen; touch keeps
 * scrolling the page). It stays inside the focus area, double-click puts it
 * back, and a new session starts it in its place. */
/* Paper bits: while the receipt is dragged, pieces rip off its torn edge and
 * fall. Each rip is one piece (small crumb, medium scrap or, now and then, a
 * big strip) plus a couple of crumbs. A piece first peels: it hangs on by its
 * top edge and swings, then lets go and falls; bigger pieces catch more air,
 * so they fall slower, sway wider and tumble in 3D (the face darkens as it
 * turns away). Every piece has a jagged outline with a light fibrous rim, like
 * torn thermal paper. A big rip gives the receipt a small tug. Kept sparse:
 * one rip per ~60px moved, at most 14 pieces in the air. None with reduced
 * motion. */
const paperBits = (() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  let travel = 0, live = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);

  // Jagged outline: walk round an irregular blob; the edges get fine zigzags
  // (the torn fibre), deeper on the side that was ripped (the top).
  function tornPolygon() {
    const pts = [], n = Math.round(rnd(14, 22)), off = rnd(0, Math.PI * 2);
    for (let k = 0; k < n; k++) {
      const a = off + (k / n) * Math.PI * 2;
      const torn = Math.sin(a) < -0.2;            // top side
      const r = 0.5 * (torn ? rnd(0.62, 1) : rnd(0.82, 1));
      pts.push(`${(50 + Math.cos(a) * r * 100).toFixed(1)}% ${(50 + Math.sin(a) * r * 100).toFixed(1)}%`);
    }
    return `polygon(${pts.join(',')})`;
  }

  function piece(x, y, size, mx) {
    const kind = size < 8 ? 'crumb' : 'scrap';
    const w = size * rnd(0.8, 1.6), h = size * rnd(0.55, 1.05);
    const el = document.createElement('i');
    el.className = `paper-bit ${kind}`;
    el.style.cssText = `left:${(x - w / 2).toFixed(1)}px;top:${y.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px;` +
      `--shape:${tornPolygon()}`;
    if (kind === 'scrap') el.appendChild(document.createElement('b')); // paper face inside the fibre rim
    document.body.appendChild(el);
    live++;

    // Air: big pieces fall slower, sway wider, tumble more; crumbs drop.
    const air = Math.min(1, (size - 2) / 22);
    const dur = rnd(1100, 1500) + air * 1200;
    const fall = rnd(110, 170) + air * 60;
    const throwX = -mx * rnd(0.4, 1) + rnd(-12, 12);
    const sway = (6 + air * 26) * (Math.random() < 0.5 ? -1 : 1);
    const swings = 1.5 + air * 1.5;
    const spinZ = rnd(-1, 1) * (kind === 'crumb' ? 720 : 220);
    const tumble = (Math.random() < 0.5 ? -1 : 1) * (kind === 'crumb' ? 0 : rnd(360, 720));
    const peel = kind === 'crumb' ? 0 : 0.14;       // share of the time spent tearing off
    const frames = [], N = 18;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      let tx, ty, rz, rx, op = 1;
      if (t <= peel) {
        // Hanging by the top edge, swinging out as it tears.
        const q = t / peel;
        tx = 0; ty = q * 2;
        rz = Math.sin(q * Math.PI * 1.5) * 18 * Math.sign(sway); rx = q * 25;
      } else {
        const q = (t - peel) / (1 - peel);
        const g = q * q * (1 - air * 0.45) + q * air * 0.45; // less acceleration with more air
        tx = throwX * (1 - (1 - q) ** 2) + Math.sin(q * Math.PI * swings) * sway;
        ty = 2 + g * fall;
        rz = (peel ? 18 * Math.sign(sway) : 0) + spinZ * q + Math.cos(q * Math.PI * swings) * air * 25;
        rx = 25 * Math.sign(peel) + tumble * q;
        op = q < 0.75 ? 1 : 1 - (q - 0.75) / 0.25;
      }
      const shade = 0.72 + 0.28 * Math.abs(Math.cos(rx * Math.PI / 180)); // turning away = darker
      frames.push({
        transform: `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) perspective(120px) rotateZ(${rz.toFixed(1)}deg) rotateX(${rx.toFixed(1)}deg)`,
        filter: `brightness(${shade.toFixed(2)})`, opacity: op,
      });
    }
    el.animate(frames, { duration: dur, easing: 'linear' }).onfinish = () => { el.remove(); live--; };
  }

  return (wrap, mx, my) => {
    travel += Math.hypot(mx, my);
    if (travel < 60 || live >= 14) return;
    travel = 0;
    const r = wrap.getBoundingClientRect();
    const x = r.left + rnd(0.06, 0.94) * r.width, y = r.bottom - rnd(6, 12);
    // Sizes: mostly medium scraps, some crumbs, now and then a big strip.
    const roll = Math.random();
    const size = roll < 0.3 ? rnd(3, 7) : roll < 0.85 ? rnd(9, 16) : rnd(18, 28);
    piece(x, y, size, mx);
    for (let c = 0, n = size > 8 ? Math.round(rnd(1, 3)) : 0; c < n && live < 14; c++) piece(x + rnd(-10, 10), y + rnd(-2, 3), rnd(2, 4.5), mx);
    // A big rip tugs the receipt.
    if (size > 17) wrap.querySelector('.receipt').animate(
      [{ transform: 'none' }, { transform: `translate(${rnd(-1, 1).toFixed(1)}px,2px) rotate(${rnd(-0.6, 0.6).toFixed(2)}deg)` }, { transform: 'none' }],
      { duration: 180, easing: 'ease-out' });
  };
})();

const receiptDrag = (() => {
  const wrap = document.querySelector('.receipt-wrap');
  let dx = 0, dy = 0, ax = 0, ay = 0, start = null; // ax/ay: offset currently on screen
  const apply = () => { ax = dx; ay = dy; wrap.style.translate = dx || dy ? `${dx}px ${dy}px` : ''; };
  // Stays inside the focus area (between the bars), with a small margin, so
  // moving it never makes the area scroll.
  const area = wrap.closest('.focus');
  const clamp = () => {
    const r = wrap.getBoundingClientRect(), f = area.getBoundingClientRect(), m = 12;
    const bx = r.left - ax, by = r.top - ay; // resting position
    dx = Math.min(f.right - m - bx - r.width, Math.max(f.left + m - bx, dx));
    dy = Math.min(f.bottom - m - by - r.height, Math.max(f.top + m - by, dy));
  };
  wrap.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    e.preventDefault();
    start = { x: e.clientX - dx, y: e.clientY - dy };
    wrap.setPointerCapture(e.pointerId);
    wrap.classList.add('dragging');
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!start) return;
    const px = dx, py = dy;
    dx = e.clientX - start.x; dy = e.clientY - start.y;
    clamp(); apply();
    paperBits(wrap, dx - px, dy - py);
  });
  const drop = () => { if (!start) return; start = null; wrap.classList.remove('dragging'); };
  wrap.addEventListener('pointerup', drop);
  wrap.addEventListener('pointercancel', drop);
  wrap.addEventListener('dblclick', () => { dx = dy = 0; apply(); });
  addEventListener('resize', () => { if (dx || dy) { clamp(); apply(); } });
  return { reset() { dx = dy = 0; apply(); } };
})();

// Served by server.mjs: ask Claude for the plan. From file:// there is no server: stay local.
async function requestClaudePlan() {
  if (!/^https?:$/.test(location.protocol) || noPlanner) return;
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
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      // Static hosting (e.g. Vercel without the planner): no Claude here, so
      // stop asking and plan locally without an error note.
      noPlanner = true; reason = '';
      throw new Error('no planner endpoint');
    }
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
  receiptDrag.reset();
  S.session++;
  S.phaseStart = S.vt; S.phaseLen = S.focusMin * 60; S.paused = false;
  S.plan = withEnds({ ...planBreak(S.breakMin, { history: store.history, focusMin: S.focusMin }), source: 'local' });
  unmountCoach();
  stopStandCheck();
  if (store.standCheck) StandCheck.preload().catch(() => {}); // ready before the break
  show('focus');
  $('focus').classList.remove('paused');
  setText($('fPause').firstChild, 'Pause ');
  setText($('fLabel'), `Focus / Session ${pad(S.session)} / ${fmtShort(S.focusMin * 60)}`);
  setDiscLabel(`Pomodoro / Focus / Session ${pad(S.session)} / ${fmtShort(S.focusMin * 60)}`.toUpperCase());
  showPlan();
  requestClaudePlan();
  setBar('Focus', ['Session', pad(S.session)], ['Length', mmss(S.phaseLen)]);
  setFooter('Heads down. The coach will call you when it is time to move.', [['Space', 'Pause'], ['B', 'Break now']]);
  keepAwake(true);
  beep([523, 659]);
}

/* ---------- The record ----------
 * Geometry (SVG units): record centre C, tonearm pivot P. The needle sits on
 * the outer groove at the start and reaches the label at the end; the arm
 * angle for a groove radius r comes from the triangle C-P-needle. */
const DISC = { cx: 320, cy: 320, px: 680, py: 70, arm: 420, rOut: 278, rIn: 172 };
(function buildDisc() {
  const g = $('discGrooves');
  let html = '';
  for (let r = 170, i = 0; r <= 286; r += 4, i++) html += `<circle cx="320" cy="320" r="${r}" class="${i % 3 ? 'groove' : 'groove g2'}"/>`;
  // Sheen: two bright groove arcs opposite each other, so the spin shows.
  for (const a0 of [-62, 118]) {
    for (let r = 178; r <= 282; r += 8) {
      const a = (a0 * Math.PI) / 180, b = ((a0 + 26) * Math.PI) / 180;
      const x1 = 320 + r * Math.cos(a), y1 = 320 + r * Math.sin(a), x2 = 320 + r * Math.cos(b), y2 = 320 + r * Math.sin(b);
      html += `<path class="sheen" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}"/>`;
    }
  }
  g.innerHTML = html;
})();
function armAngle(p) {
  const { cx, cy, px, py, arm, rOut, rIn } = DISC;
  const r = rOut - (rOut - rIn) * Math.min(1, Math.max(0, p));
  const d = Math.hypot(cx - px, cy - py);
  const alpha = Math.acos((d * d + arm * arm - r * r) / (2 * d * arm));
  return (Math.atan2(cy - py, cx - px) - alpha) * 180 / Math.PI;
}
function setDiscLabel(text) {
  // Repeat the label round the ring (~74 characters fill it at this size).
  let s = '';
  while (s.length < 74) s += text + '  /  ';
  setText($('discRingText'), s.slice(0, 74));
}

function renderFocus() {
  const left = S.phaseLen - (S.vt - S.phaseStart);
  if (left <= 0) return startBreak();
  const t = mmss(left);
  setText($('fCountdown'), t);
  const p = 1 - left / S.phaseLen;
  $('fProgress').style.strokeDashoffset = String(1 - p);
  $('tonearm').setAttribute('transform', `translate(${DISC.px} ${DISC.py}) rotate(${armAngle(p).toFixed(2)})`);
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
  startStandCheck();
  beep([880, 660, 880]);
}

/* Stand check during the break: while you're still seated (after a short
 * grace period to get up), the break clock waits. Off, loading or failed
 * never holds anything: the break then runs as usual. */
function startStandCheck() {
  S.holding = false;
  if (!store.standCheck) { S.stand = null; $('bStand').hidden = true; return; }
  S.stand = 'loading';
  S.standGraceUntil = performance.now() + 8000;
  $('bStand').hidden = false;
  showCam(true);
  StandCheck.start($('camVideo'), (state) => { S.stand = state; camState(state); }, drawFace($('camBox')));
}
/* Floating camera view (top-right). Visible whenever the camera is on; "Hide"
 * folds it to its status bar (remembered), the camera itself keeps running. */
function showCam(on) {
  const f = $('camFloat');
  f.hidden = !on;
  f.classList.remove('seated');
  f.querySelector('.facebox').hidden = true;
  setCamCollapsed(!!store.camCollapsed);
  if (on) setText($('camState'), 'Starting…');
}
function camState(state) {
  const t = state === 'loading' ? 'Starting…'
    : state === 'seated' ? 'Sitting'
    : state === 'standing' ? 'Standing ✓'
    : `Off · ${state.slice(6)}`;
  setText($('camState'), t);
  $('camState').title = t; // full text if it's cut off
}
function setCamCollapsed(c) {
  $('camFloat').classList.toggle('collapsed', c);
  setText($('camHide'), c ? '+' : '−');
  const label = c ? 'Show camera view' : 'Hide camera view';
  $('camHide').setAttribute('aria-label', label); $('camHide').title = label;
  $('camHide').setAttribute('aria-expanded', String(!c));
}
$('camHide').addEventListener('click', () => {
  store.camCollapsed = !store.camCollapsed; save();
  setCamCollapsed(store.camCollapsed);
});

// Draw the detected face (fractions of the frame) as a box on a mirrored view.
function drawFace(box) {
  const fb = box.querySelector('.facebox');
  return (face, aspect) => {
    box.style.aspectRatio = String(aspect);
    fb.hidden = !face;
    if (!face) return;
    Object.assign(fb.style, {
      left: `${(1 - face.x - face.w) * 100}%`, top: `${face.y * 100}%`,
      width: `${face.w * 100}%`, height: `${face.h * 100}%`,
    });
  };
}

function stopStandCheck() {
  StandCheck.stop();
  stopCamTest();
  showCam(false);
  S.stand = null; S.holding = false;
  $('bStand').hidden = true;
  $('bStand').classList.remove('seated');
}
function standHolds() {
  return S.screen === 'break' && !S.done && S.stand === 'seated'
    && performance.now() > S.standGraceUntil && !document.hidden;
}
function renderStand() {
  if (!S.stand) return;
  const grace = performance.now() <= S.standGraceUntil;
  let text;
  if (S.stand === 'loading') text = 'starting camera…';
  else if (S.stand.startsWith('error:')) text = `off · ${S.stand.slice(6)}`;
  else if (S.stand === 'standing') text = 'standing ✓';
  else if (grace) text = 'stand up and step back';
  else text = 'still seated · the timer waits until you stand';
  setText($('bStandText'), text);
  $('bStand').classList.toggle('seated', S.holding);
  $('camFloat').classList.toggle('seated', S.holding);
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
      setText($('bLabel'), `Stretch ${i + 1} of ${n} / ${st.area}`);
      setText($('bScene'), `Int. your desk / ${st.area}`);
      setText($('bPage'), `${i + 1}.`);
      setText($('bPath'), `~/break/${String(i + 1).padStart(2, '0')}-${st.area.toLowerCase().replace(/\s+/g, '-')}.txt`);
      setBar('Break / Stand up', ['Stretch', `${pad(i + 1)}/${pad(n)}`], ['Length', mmss(S.phaseLen)]);
      [...$('bPlan').children].forEach((li, k) => { li.className = k < i ? 'done' : k === i ? 'now' : ''; });
      $('bNext').disabled = i >= n - 1;
      if (i > 0) beep([784]);
    }
    const sLeft = S.plan.ends[i] - (elapsed + S.skip);
    setText($('bStretchLeft'), mss(Math.min(sLeft, left)));
    const t = mmss(left);
    setText($('bCountdown'), t);
    $('bProgress').style.transform = `scaleX(${Math.max(0, left / S.phaseLen)})`;
    document.title = `${t} · Break${S.paused ? ' (paused)' : S.holding ? ' (stand up)' : ''}`;
    setText($('bTimerLabel'), S.holding ? 'Stand up to continue' : 'Back to work in');
    renderStand();
  }

  if (S.coach) {
    if (!S.paused) S.ct += dtReal;
    const st = S.coach.update(S.ct);
    setText($('bCue'), S.paused ? 'Paused' : S.holding ? 'Stand up first' : st.cue);
    if (!S.done) setText($('bRep'), `rep ${st.rep}`);
  }
}

function finishBreak() {
  S.done = true;
  stopStandCheck();
  mountCoach(WAVE);
  setText($('bLabel'), `Break done / ${S.plan.items.length} stretch${S.plan.items.length > 1 ? 'es' : ''}`);
  setText($('bTimerLabel'), 'Break over');
  setText($('bCountdown'), '00:00');
  $('bProgress').style.transform = 'scaleX(0)';
  setText($('bStretchLeft'), '0:00');
  setText($('bRep'), 'done');
  setText($('bScene'), 'Int. your desk / the end');
  setText($('bPage'), `${S.plan.items.length + 1}.`);
  setText($('bPath'), '~/break/the-end.txt');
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

/* ---------- Lofi music ----------
 * A station from js/lofi.js plays under every screen until it's turned off.
 * The choice and volume are remembered; after a reload the music comes back
 * on the first click or key press (browsers don't let audio start on its own). */
store.music ||= { station: 'off', last: 'late-night', vol: 60 };
const musicEl = $('music'), musicMenu = $('musicMenu'), musicBtn = $('musicBtn');
$('musicList').innerHTML = [['off', 'Off', ''], ...Object.entries(Lofi.STATIONS).map(([id, st]) => [id, st.name, st.texture ? `${st.texture} / ${st.bpm}` : `${st.bpm} bpm`])]
  .map(([id, name, meta]) => `<label class="mm-opt"><input type="radio" name="lofi" value="${id}"><span class="mm-mark"></span><span class="mm-name">${name}</span><span class="mm-meta">${meta}</span></label>`).join('');
function syncMusic() {
  const id = store.music.station;
  setText($('musicV'), id === 'off' ? 'Off' : Lofi.STATIONS[id].name);
  musicEl.classList.toggle('on', Lofi.playing);
  for (const r of document.getElementsByName('lofi')) r.checked = r.value === id;
  $('musicVol').value = store.music.vol;
  setText($('musicVolV'), `${pad(store.music.vol)}`);
}
function setStation(id) {
  store.music.station = id;
  if (id !== 'off') { store.music.last = id; Lofi.setVolume(store.music.vol / 100); Lofi.play(id); } else Lofi.stop();
  save(); syncMusic();
}
const toggleMusic = () => setStation(store.music.station === 'off' || !Lofi.playing ? store.music.last : 'off');
function openMusic(open) {
  musicMenu.hidden = !open;
  musicBtn.setAttribute('aria-expanded', String(open));
  if (open) (document.querySelector('input[name="lofi"]:checked') || musicMenu.querySelector('input')).focus({ preventScroll: true });
}
musicBtn.addEventListener('click', () => openMusic(musicMenu.hidden));
$('musicList').addEventListener('change', (e) => setStation(e.target.value));
$('musicVol').addEventListener('input', (e) => { store.music.vol = +e.target.value; Lofi.setVolume(store.music.vol / 100); syncMusic(); });
$('musicVol').addEventListener('change', save);
document.addEventListener('pointerdown', (e) => { if (!musicMenu.hidden && !musicEl.contains(e.target)) openMusic(false); });
musicMenu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); openMusic(false); musicBtn.focus(); } });
// Resume the saved station on the first gesture after load.
const resumeMusic = (e) => {
  removeEventListener('pointerdown', resumeMusic, true); removeEventListener('keydown', resumeMusic, true);
  if (e.type === 'keydown' && /^m$/i.test(e.key)) return; // M itself toggles
  if (store.music.station !== 'off' && !Lofi.playing) { Lofi.setVolume(store.music.vol / 100); Lofi.play(store.music.station); syncMusic(); }
};
addEventListener('pointerdown', resumeMusic, true); addEventListener('keydown', resumeMusic, true);
syncMusic();

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || modal.open) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === ' ' && !typing && e.target.tagName !== 'BUTTON') { e.preventDefault(); togglePause(); }
  else if (typing) return;
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && S.screen === 'setup' && e.target.name !== 'rhythm') {
    e.preventDefault();
    selectCard(cardIndex() + (e.key === 'ArrowRight' ? 1 : -1));
  }
  else if (e.key === 'm' || e.key === 'M') toggleMusic();
  else if ((e.key === 'b' || e.key === 'B') && S.screen === 'focus') startBreak();
  else if ((e.key === 'n' || e.key === 'N') && S.screen === 'break') nextStretch();
  else if (e.key === 'Enter' && S.screen === 'break' && S.done && e.target.tagName !== 'BUTTON') startFocus();
});

/* ---------- Loop ----------
 * The clock follows real elapsed time, so a timer keeps running while the tab
 * is in the background (browsers stop requestAnimationFrame there). A 1 s
 * interval keeps the phases moving whenever frames stop: focus still ends, the break
 * still starts and beeps, and the tab title shows the countdown. */
let last = performance.now();
function tick(now) {
  const dt = Math.max(0, (now - last) / 1000);
  last = now;
  const hold = standHolds();
  if (hold && !S.holding) beep([440, 330]); // nudge: still sitting
  S.holding = hold;
  if (S.screen !== 'setup' && !S.paused && !S.holding) S.vt += dt * SPEED;
  if (S.screen === 'focus') renderFocus();
  else if (S.screen === 'break') renderBreak(Math.min(0.25, dt)); // animation never jumps
}
function loop(now) {
  tick(now);
  requestAnimationFrame(loop);
}
// Also covers a window that is covered or minimised without being reported hidden.
setInterval(() => { if (performance.now() - last > 900) tick(performance.now()); }, 1000);

function tickClock() {
  const d = new Date();
  setText($('clock'), `${pad(d.getHours())}:${pad(d.getMinutes())}`);
}
tickClock();
setInterval(tickClock, 1000);

enterSetup();
requestAnimationFrame(loop);
