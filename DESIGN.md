# DESIGN.md — Pomodoro for remote workers

Audience: remote workers who stand up at the break and reach for their phone.
The break screen's job is to be the thing they look at instead — from across
the room. The rest of the app exists to get them there on a good rhythm.

References: `refs/01-terminal-map.png` (instrument-panel labels, 1px rules),
`refs/02-sentinel-orange.png` (near-black + a single orange),
`refs/03-line-machine.png` (white line-art figure on black, FIG. labels, frame
lines that run past the panel edges).

## Principles

1. **Readable from 2 meters.** Every primary element (coach, stretch name,
   countdown, current cue) must be legible from a standing position ~2 m from
   a laptop. Size in viewport units, not px.
2. **Terminal, not dashboard.** Monospace everything, uppercase labels, 1px
   rules. It should feel like an instrument, not an app.
3. **Nothing fake.** Every number on screen is real: the countdown, the local
   clock, the phase of the stretch, joint angles drawn from the animation. No
   decorative stats, no sample data, no placeholder metrics.
4. **One accent, used for "now".** Orange marks only what is live: the current
   cue, the progress line, the motion being performed, the selected option —
   plus the single primary action on a screen. Everything else is white or
   grey.

## Color

| Token        | Value     | Use                                        |
| ------------ | --------- | ------------------------------------------ |
| `--bg`       | `#0b0b0b` | Page background. Near-black, not `#000`.   |
| `--fg`       | `#f2f2f2` | Coach line-art, countdown, stretch name.   |
| `--dim`      | `#8a8a8a` | Labels, secondary text (5.9:1 on `--bg`).  |
| `--line`     | `#2a2a2a` | 1px structural rules and frame lines.      |
| `--accent`   | `#ff6a1a` | The single accent. Live state only.        |

No gradients. No glow, blur, or shadows. No translucency. Flat fills only.

## Type

- One family: system monospace stack
  `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace`.
  No webfont download — the break screen must appear instantly.
- `font-variant-numeric: tabular-nums` on the countdown so digits never shift.
- Scale (landscape):
  - Countdown: `clamp(56px, 8.2vw, 200px)`, weight 300–400.
  - Stretch name: `clamp(28px, 4.2vw, 84px)`, uppercase, tight tracking.
  - Current cue: `clamp(20px, 2.4vw, 44px)`.
  - Labels: 12–14px uppercase, `+0.08em` tracking, `--dim`. Labels are for
    up-close reading only; nothing essential lives in a label.

## Lines and structure

- **1px rules** for all UI structure (`--line`). Frame lines extend to the
  viewport edges, like the panel grid in ref 03.
- **Few boxes.** Regions are separated by rules, not surfaces; no rounded
  containers. The one exception is the setup rhythm picker: its options are
  **terminal-window cards** (see 01 Setup): a slightly lighter fill
  (`#131313`, title bar `#1c1c1c`) inside a 1px frame. Their three window
  dots are the only round shapes in the UI.
- Corners are square. `border-radius: 0` everywhere in the product UI.
- **Live marker = solid orange square.** Never use `▸`, `›`, or chevrons as
  decoration: they read as disclosure toggles and promise a click that does
  nothing. Nothing on this screen should look interactive unless it is.
- **Exception — the coach.** The coach's strokes are thicker than 1px because
  a 1px figure disappears at 2 m. The coach is the only element allowed weight.

## App flow

`01 Setup → 02 Focus → 03 Break → (Start focus) → 02 Focus → …`

- **01 Setup** — pick a focus / break rhythm. Three presets
  (`25/5 Classic`, `50/10 Deep work`, `90/20 Flow`) plus **Custom** (focus
  typed as mm:ss, focus 00:10–180:00, break 00:10–60:00). The Custom card
  only shows its lengths; clicking it (or Enter on it) opens a **modal** —
  one more terminal window with coloured dots and an orange frame on a dark
  scrim — with two mm:ss fields, Cancel and Save (↵). Invalid values are
  flagged in orange inside the modal; Esc, Cancel or a click outside closes
  it without changes. Swiping onto the Custom card selects it without
  opening the modal. One preset
  carries a `SUGGESTED` tag and a one-line reason:
  - first visit: by time of day (morning → 50/10, afternoon/evening → 25/5);
  - returning: the rhythm used last time.
  Options are **cards in a sideways strip** (a radio group): each card is a
  terminal window — a title bar with three window dots on the left, the
  path centred (`~/rhythm/classic`) and a `[ ]` / `[x]` mark on the right, then the numbers, a focus:break bar drawn in
  block characters (grey focus, orange break), name and use. The row starts at
  the column's left edge, in line with the title. The setup column is up to
  1400 px wide and the cards share it (4 across, 264–340 px each), so on
  screens ≥ ~1200 px all four fit exactly between the column edges. Narrower
  (and on phones, min(300px, 78vw) per card), the row is full-bleed: it
  scrolls sideways (swipe, trackpad, mouse drag) with the first card still in
  line with the title and the rest running off the right of the window; ← →
  buttons sit under it, only then. Choosing is explicit: click / tap a card,
  or ← → keys / buttons to step, which scrolls the chosen card into view;
  scrolling alone never changes the choice. Unselected cards sit at 55%
  opacity; the selected card gets an orange frame, an orange line under the
  title bar, an orange `[x]`, and its window dots turn red / yellow / green,
  Apple style (grey on the others, like inactive windows, until hovered). No
  counter or hint text.

### ASCII background

Behind every screen, a fixed canvas draws a slow field of characters
(` .·:-=+*#`, 16 px cells, ~12 fps) from a few moving sine waves, like a
terminal idling. Contrast stays very low (greys `#141414`–`#363636`) so text
always reads first. Three white highlights wander over it on their own: each
glides (ease-in-out, 2.5–4.5 s) to a random spot, rests, then moves on,
lifting the characters under it towards `#e8e8e8` with a soft edge. Cards and
panels keep a solid background so the field never shows through them. The
field brightens a little around the pointer, dims further
on the break screen, and is a single still frame under reduced motion.

**Forest (setup screen only).** In the empty space between the setup content
and the bottom bar, the same grid draws a row of ASCII pines (`^`, `/^\`,
`//^\\`, trunk `|`; greys `#3a3a3a`–`#454545`), a ground line of `. , ' "`,
and a cat (`/\_/\ ( o.o)`, `#a8a8a8`) that walks between the trees, sits,
blinks, flicks its tail and sometimes pounces at a firefly (`*` in the
orange accent; a few more blink among the trees). The pines shrink to fit
the free rows; with fewer than 4 free rows (short windows, phones) the
forest is not drawn, so it never sits behind text or buttons. The field is
left out of the forest band. Reduced motion: still, cat sitting.
- **02 Focus** — the countdown is an **old vinyl record** (SVG, left; info
  column right; stacked on portrait screens). The record spins at 33⅓ rpm
  (1.8 s a turn) with two bright groove arcs so the turn shows; 1px grooves
  on `#0e0e0e`; a dark label with an orange ring, the session written round
  it, turning with the disc; the countdown (84 units, mono) stays upright in
  the middle. Progress: the tonearm travels from the outer groove to the
  label over the session, and an orange arc fills the rim clockwise from
  12 o'clock. Paused: the disc stops and the countdown dims. Reduced
  motion: no spin. Beside it: the session label, the next break's plan
  printed as a **paper receipt** — the one realistic object: thermal paper
  toned down to a warm grey (`#d6d0c3`, never white, so it doesn't glare on
  the dark UI), fibre + fine grain, faded mono print, dashed ink rules, the
  total in a darker orange (`#c9480c`), no tilt, soft drop shadow. Header
  `POMODORO COACH / BREAK PLAN`, session and time, one stretch per row
  (`01  NAME ... 01:15`), TOTAL, the coach's reason, planner, a barcode and
  `STAND UP / STRETCH / COME BACK`. A printer cut along the top, a ragged hand
  tear along the bottom (clip-path, fixed per session), two folds (shaded
  valley, sharp crease, lit ridge; middle panel a touch darker) and two soft
  handling creases. It can be picked up and moved anywhere with a mouse or pen (lifts a
  little while held, stays inside the focus area; double-click puts it back; a new
  session resets it). While it moves, pieces rip off its torn edge: mixed sizes (crumbs,
  scraps, now and then a big strip that tugs the receipt), jagged outlines
  with a light fibre rim. Each peels first (hangs by its top edge and swings),
  then falls; bigger pieces catch more air: slower, wider sway, a 3D tumble
  that darkens as they turn. One rip per ~60px moved, at most 14 pieces in
  the air, none with reduced motion. Touch keeps scrolling the page. Below it: Pause (Space), Break now (B), End session. No
  coach animation here: focus time stays calm.
- **03 Break** — starts automatically when focus ends (two-tone beep). The
  three-column break layout, one stretch at a time from the coach's plan.
  The timer column is a **screenplay page in a terminal window**, the same
  card as a selected rhythm card: `--card` fill, orange 1px frame, title bar
  with red / yellow / green window dots, the file path centred
  (`~/break/01-neck.txt`, `the-end.txt` at the end) and a blinking `● LIVE`
  on the right; mono type, no shadow or tilt — the screenplay comes from the
  layout. On it: a scene heading
  per stretch (`INT. YOUR DESK / SHOULDERS`, page number = stretch number),
  `BACK TO WORK IN` centred like a character cue, the countdown as the line,
  `(this stretch 1:12 / rep 1)` as a parenthetical, a 1px progress
  rule (orange fill), the plan as numbered shots (done = struck, now = underlined with an
  orange arrow in the margin), the planner note, and `CUT TO: FOCUS.`
  at the bottom right; at the end the heading reads `THE END`. Portrait
  screens keep only heading, cue, countdown and rule. Controls stay dark
  below the page: Pause (Space), Next stretch (N), End break.
- **Break over** — the robot waves, cue "Back to your desk". The next focus
  does **not** auto-start (the user is away from the desk); `Start focus ↵`
  is the primary action.
- The page asks for a screen wake lock during focus and break, and beeps at
  each transition (square-wave, quiet — terminal beep).

## Break planner ("coach")

- Two planners, same output shape (`{items:[{stretch, dur}], note}`):
  - **Claude** (`server.mjs`, `POST /api/plan`): when the app is served by
    the local server, focus start asks Claude (`claude-opus-5-5`, effort low,
    structured output) for the next break. It gets the stretch catalog, break
    length, focus length, time of day, session number and the last 3 breaks.
    It may choose different lengths per stretch. The server drops unknown or
    repeated ids and rescales the seconds so they sum to the break.
  - **Local** (`js/planner.js`), rule-based: ~75 s per stretch (1–6 per
    break), different areas before repeats, avoids last break and recent
    favourites, neck/back first after long focus, legs last, some randomness.
- The local plan shows at once; Claude's replaces it when it arrives, but
  only while the same focus block is running. A break that has started is
  never changed. On file://, no credentials, an error or a 25 s timeout, the
  local plan stays.
- The source is always shown: "asking Claude…" → "planned by Claude" or
  "planned locally" (plus the reason, e.g. "Claude not connected"), and the
  break screen's note starts with "Planned by Claude" / "Planned locally".
- Every plan explains itself in one line. Claude's note is one plain
  sentence (≤110 chars, no emoji, no medical claims); the local note is
  derived from the plan.
- The API key stays on the server; the browser only talks to `/api/plan`.

## Stand-up check (camera, optional)

- Off by default. A square-box toggle on the setup screen; ticking it asks for
  camera permission right away, and a refusal unticks it with a plain reason.
- During a break the camera runs an on-device face detector (MediaPipe,
  `js/standcheck.js`). A face wider than 12% of the frame means you're still
  sitting at the screen; a small face or none means you're up.
- After an 8 s grace period, while you're seated the break clock waits: the
  timer label says "Stand up to continue", the cue says "Stand up first", the
  status line turns orange and a low two-note beep sounds once.
- The camera picture lives in one floating view in the top-right corner,
  under the top bar (200 px on setup, 160 px on breaks, 120 px on short
  laptop screens, 140 px on phones): grey, mirrored, 1px frame, the detected
  face outlined by a 1px orange box, and a status bar ("Sitting" /
  "Standing ✓" / "Off · reason") with a −/+ button that folds it to the
  bar (remembered). It shows whenever the camera is on, and the frame turns
  orange while the timer is held.
- On breaks the timer column moves down while the view is open so the
  countdown is never covered; on short screens the plan list and note are
  dropped to keep the controls visible. On phones the stretch name makes
  room for it instead.
- Ticking the box starts a camera test on the setup screen with one line
  saying what the check would decide; it stops on "Stop camera test" or when
  focus starts. The camera shows as soon as it opens (before the detector
  has loaded) and stops the moment the break ends.
- Frames never leave the device. The detector library and its 230 KB model
  are fetched from jsDelivr and Google's model storage on first use.
- If the camera or model fails, the check says "off · <reason>" and the break
  runs as normal. A hidden tab never holds the clock.

## Buttons and inputs

- Square, 1px `--line-2` border, mono uppercase 14px, 48px tall, with the
  keyboard shortcut in a small bordered `kbd`. Hover: border → `--fg`.
  Press: `scale(0.97)`. Focus: 1px orange outline.
- Primary (one per screen): solid orange, near-black text.
- Ghost: no border until hover, `--dim` text — for leave/end actions.
- Number inputs: bare digits on a 1px underline that turns orange on focus or
  error.
- Only things you can press look like buttons.

## Layout

- Landscape: three columns split by 1px rules —
  `stretch name + cue | coach | countdown`. Thin top and bottom bars hold
  labels and the local clock.
- Portrait/phone: stacks to `name → coach → countdown`.
- **Top bar = segmented status line.** Cells split by full-height 1px rules:
  `■ BREAK · STAND UP | STRETCH 01/01 | LENGTH 05:00 | ////hatch//// | LOCAL hh:mm`.
  Labels `--dim`, values `--fg`. The hatched filler (45° 1px lines, 8px
  pitch, `--line`) takes the slack space. A ruler hangs from the bottom rule:
  minor ticks every 8px, major every 80px. Patterns are inline SVG, never
  CSS gradients. Only real values go in cells. On phones only the mode and
  the clock remain.
- The coach is centered and takes the full height of its column.

## The coach

- White line-art SVG on `--bg`, built from a single forward-kinematics
  skeleton (shoulders, elbows, wrists, hips, knees, ankles).
- Chosen style: **Trace** (picked from five prototypes: Blueprint, Stroke,
  Instrument, Trace, Dimensioned, Readout).
  - **Body:** Blueprint drawing — limbs as engraved capsules (1.4-unit
    hairline outline, a dark gap, a faint `#4e4e4e` keyline inside, fine
    hatch in the middle), torso trapezoid, joints as rivets (ring + pin), dashed centerline, hatched
    ground line, `FIG.01 FRONT ELEVATION` label.
  - **Guidance:** the hands' full path drawn as a faint dashed arc, a dashed
    `TARGET` line at peak hand height, and an orange trace that follows the
    hands along the arc (grows on the reach, retracts on the lower).
  - **No numbers on the figure.** It reads by shape — follow the arc to the
    line — which is what works at 2 m. Numeric readouts (joint angles,
    reach %) were tried and rejected as close-range only.
  - The orange trace is the coach's only accent: it is the live motion.
- **Plot styling (terminal feel):**
  - The coach sits on a plot: `+` registration marks every 40 units
    (`--line`), corner brackets framing the area (`--dim`), and a left-edge
    ruler (minor 10 / major 50) echoing the top bar ruler.
  - **Premium line:** like an engraved technical drawing. Hairline white
    outlines (1.1–1.4), an inner keyline on limbs, torso, head, visor, ears
    and chest port, circuit traces at 0.8–0.9, a fine 4px 0.7-unit hatch in
    the limbs; the torso stays solid so the chest circuit reads. Joints are
    rivets: a 1px ring with a grey pin.
  - The hand path is plotted as square dots (butt-capped dashes): dim dots
    for the full route, orange dots for the distance covered, and a solid
    orange block cursor at each hand.
  - Still no glow, no gradients: every mark is a hard 1px line or a flat
    square.
- **Robot character (the fun part):**
  - Head: rounded shell with ear modules, a visor, a speaker grille, crown
    circuit traces with round terminal pads (`--dim`), and an antenna whose
    square tip blinks at 1 Hz like a terminal cursor.
  - Eyes are flat orange pixels in the visor and change with the phase, so
    the coach reacts to the stretch:
    `REACH UP` open, glancing up · `HOLD · BREATHE` happy `^ ^` ·
    `LOWER SLOWLY` open · `RELAX` closed `- -`. Two short blinks per cycle.
  - Chest: circuit traces (`--dim`, 45° bends, terminal pads) from a square
    core. The core fills orange only during HOLD — "charging".
  - The orange of the eyes/core follows the accent rule: it only shows
    what's live (the current phase).
  - Inspired by circuit-line robot art, translated to flat lines: no glowing
    eyes, no light bloom, no metallic shading.
- **Stretch library** (`js/stretches.js`): Overhead reach (shoulders), Side
  bend (back), Neck tilt (neck), Chest opener (chest), Half squat (legs),
  Calf raises (legs), Shoulder shrugs (neck). Each is a looped list of
  steps (`cue`, duration, target pose, eye mood, hold). Pose parameters:
  shoulder and elbow angles per arm, heel rise, side lean, head tilt,
  squat, shrug — legs use 2-bone IK so knees bend correctly.
- The coach faces the user like a mirror: "lean right" leans toward the
  viewer's right.
- The hand trace and `TARGET` line appear only where the hands travel
  (reach, side bend, chest opener, squat).
- Motion is body motion, not UI motion: joints use **ease-in-out (sine)** so
  limbs accelerate and settle like a person, and timing is slow and calm.
  (UI rules like "ease-out, under 300ms" apply to UI transitions, not to a
  demonstration of a human movement.)
- The on-screen cue is driven by the same clock as the figure, so text and
  pose never disagree.
- `prefers-reduced-motion`: the figure holds the peak pose, still; the cue
  and countdown keep working.

## Lofi music (optional)

- Background music the user picks from the top bar: a `LOFI <station>` cell
  with four tiny level bars (grey and still when off, orange and moving while
  it plays). It opens a small terminal window like the rhythm cards (orange
  frame, window dots, `~/lofi`): stations as a `[ ] / [x]` list with their
  tempo, a 1px volume slider with a square orange thumb, a note. `M` plays /
  stops from anywhere. On phones the cell is just the level bars.
- Stations (tempo / groove / texture): **Off**, **Late night** (72, boom-bap),
  **Rainy window** (64, softer drums, rain), **Coffee shop** (84, brighter),
  **Sunday morning** (78, major, busier melody), **Night drive** (90, minor,
  straighter swing), **Snowfall** (58, half-time, dark, wind), **Campfire**
  (70, brushes, fire crackle), **Tokyo rooftop** (86, half-time, pentatonic
  melody), **Library** (60, no drums, keys only). The list shows tempo and
  texture; it scrolls when the window is short.
- Generated live with Web Audio (`js/lofi.js`), so there are no audio files,
  no streams and nothing to license, and it never loops the same way twice:
  electric-piano chords strummed a little, a round bass, a swung and
  humanised kick / snare / hat kit (the drums sit out every 8th bar), the odd
  melody note through a dark tape delay, vinyl crackle, a slow tape wobble on
  the pitch and a warm low-pass on everything. Fades in and out; switching
  station changes on the next bar.
- It plays under every screen until turned off. Station and volume are
  saved (`pomo.v1` → `music`); after a reload the music comes back on the
  first click or key press, because browsers don't let audio start on its own.

## Motion in the UI

- No entrance animations on text. The countdown updates once per second with
  no transition.
- The only moving things are the coach and the 1px progress line. UI state
  changes (option select, button press) use ≤160 ms ease-out.

## Files

- `index.html` — all three screens.
- `css/app.css` — tokens and styles.
- `js/stretches.js` — stretch library (also read by the server, so the catalog
  Claude sees is the same one the coach draws) · `js/planner.js` — local planner ·
  `js/coach.js` — robot drawing + animation · `js/lofi.js` — generated lofi music · `js/app.js` — flow, timers,
  storage (`localStorage` key `pomo.v1`).
- `?speed=N` in the URL runs the timers N× faster, for testing. The top bar
  then shows "Test speed N×" in orange, so test mode is never mistaken for real time.
- Timers follow real elapsed time and keep running in a background or
  covered window (a 1 s interval takes over whenever frames stop).
- Custom rhythm is typed as mm:ss, the same format as the countdown it
  becomes: 05:00 is five minutes, 00:30 is thirty seconds. "." works as the
  separator (phone number pads have no colon); digits alone read like a
  clock ("5" → 05:00, "0030" → 00:30) and are tidied to mm:ss on blur.
  Focus 00:10–180:00, break 00:10–60:00. No unit switch.
- `server.mjs` — serves `index.html`, `css/`, `js/` on 127.0.0.1:5178 and
  `POST /api/plan`. `npm start`; see README.md.
