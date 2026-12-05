# Pomodoro coach

A Pomodoro timer in a terminal design style: setup (pick a rhythm card) →
focus (vinyl record countdown + paper receipt with the next break) → break
(robot coach demonstrating stretches + screenplay page timer). Optional
generated lofi music from the top bar.

**Read [DESIGN.md](DESIGN.md) before any visual change.** It is the source of
truth for tokens, every screen, the coach, motion and the music, and it must
be updated in the same commit as any design change.

## Stack and files

- Vanilla HTML / CSS / JS, classic global scripts, no build step.
- `index.html` (all screens) · `css/app.css` · `js/app.js` (flow, timers,
  storage, receipt drag + paper scraps, music picker) · `js/coach.js` (robot
  SVG + animation) · `js/stretches.js` · `js/planner.js` · `js/standcheck.js`
  · `js/ascii.js` (animated ASCII background) · `js/forest.js` (ASCII forest
  + cat on setup) · `js/lofi.js` (Web Audio lofi engine, 9 stations).
- `server.mjs`: optional Node server that lets Claude plan breaks
  (`npm start`); without it a local planner is used.
- State in `localStorage` key `pomo.v1` (history, days, `music`).

## Design rules (from the user)

- Everything stays inside the design system so it feels consistent even when
  elements differ: dark surfaces, mono type, 1px lines, one orange accent
  (`--accent #ff6a1a`), square corners.
- Cards and windows share the "terminal window" look: `.rc-bar` title bar with
  red / yellow / green dots when active, orange 1px frame.
- Exception the user chose: the focus receipt is realistic paper (warm grey
  `#d6d0c3`, grain, folds, torn edge, shadow), draggable, with paper scraps
  ripping off while dragged.
- No "AI slop" decoration: no numbered section eyebrows ("01 — Rhythm"),
  counters or filler percentages. Label separator is " / ", not "·".
- Robot linework is "premium engraved": hairline outlines with inner keylines,
  fine hatch, rivet joints.

## Working on it

- Run locally: `PORT=5178 node server.mjs`, open http://127.0.0.1:5178.
  Add `?speed=60` to run timers fast for testing.
- Check changes in the browser at desktop (e.g. 1388×877) and mobile (375×812)
  sizes; the top bar and focus / break layouts are the usual places to break.
- Deploy: push to `main` on GitHub (`melfanzaa/pomodoro-timer`); Vercel
  builds automatically. Check the deploy with
  `gh api repos/melfanzaa/pomodoro-timer/commits/<sha>/status --jq .state`.

## Open items

- The project's `*.vercel.app` production domain was deleted by accident.
  It must be re-added in Vercel → Settings → Domains (wanted:
  `pomodoro-timer.vercel.app`, or an available alternative). After that,
  update the live URL in README.md.
