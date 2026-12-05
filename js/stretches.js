/* Stretch library.
 *
 * A stretch is a list of steps. Each step eases the body from the previous
 * step's pose to `to` over `dur` seconds (sine in-out), then the list loops.
 * A step without `to` keeps the previous pose (a hold).
 *
 * Pose parameters (front view, the coach faces the user like a mirror):
 *   aL, aR   shoulder angle in degrees: 0 = arm down, 90 = out to the side, 180 = overhead
 *   bL, bR   elbow bend in degrees, rotating the forearm further the same way
 *   rise     heel raise (viewBox units)
 *   lean     side bend at the waist, degrees; + leans to the viewer's right (the user's right, mirrored)
 *   tilt     head tilt, degrees; + tilts toward the viewer's right
 *   squat    0..1 knee bend
 *   shrug    shoulder lift (viewBox units)
 *
 * Step options:
 *   arc      extra elbow bend at mid-transition, so sweeping arms look natural
 *   hold     marks a hold: the chest core charges
 *   pulse    small deltas breathed in and out across the step
 *   mood     robot eyes: 'open' | 'up' (open, glancing up) | 'happy' | 'closed'
 */
const REST = { aL: 6, aR: 6, bL: 6, bR: 6, rise: 0, lean: 0, tilt: 0, squat: 0, shrug: 0 };
const pose = (o) => ({ ...REST, ...o });

const ARMS_UP = pose({ aL: 172, aR: 172, bL: 0, bR: 0 });

const STRETCHES = [
  {
    id: 'reach', name: 'Overhead reach', area: 'Shoulders', trail: true, target: true,
    how: 'Feet hip-width. Sweep both arms out and up, rise onto your toes, breathe at the top, lower slowly.',
    steps: [
      { cue: 'Reach up', dur: 2.5, to: pose({ aL: 164, aR: 164, bL: 0, bR: 0, rise: 7, shrug: 6 }), arc: 18, mood: 'up' },
      { cue: 'Hold · breathe', dur: 3.5, hold: true, pulse: { aL: 4, aR: 4, rise: 2 }, mood: 'happy' },
      { cue: 'Lower slowly', dur: 2.5, to: REST, arc: 18, mood: 'open' },
      { cue: 'Relax', dur: 1, mood: 'closed' },
    ],
  },
  {
    id: 'sidebend', name: 'Side bend', area: 'Back', trail: true,
    how: 'Arms overhead. Lean to one side from the waist, keep your hips still, then switch sides.',
    steps: [
      { cue: 'Arms up', dur: 2.2, to: ARMS_UP, arc: 14, mood: 'up' },
      { cue: 'Lean right', dur: 2.4, to: pose({ ...ARMS_UP, lean: 16 }), mood: 'open' },
      { cue: 'Hold · breathe', dur: 2.5, hold: true, pulse: { lean: 2 }, mood: 'happy' },
      { cue: 'Back to center', dur: 1.8, to: ARMS_UP, mood: 'open' },
      { cue: 'Lean left', dur: 2.4, to: pose({ ...ARMS_UP, lean: -16 }), mood: 'open' },
      { cue: 'Hold · breathe', dur: 2.5, hold: true, pulse: { lean: -2 }, mood: 'happy' },
      { cue: 'Back to center', dur: 1.8, to: ARMS_UP, mood: 'open' },
      { cue: 'Lower arms', dur: 2.2, to: REST, arc: 14, mood: 'open' },
      { cue: 'Relax', dur: 0.8, mood: 'closed' },
    ],
  },
  {
    id: 'necktilt', name: 'Neck tilt', area: 'Neck', trail: false,
    how: 'Shoulders down and loose. Let one ear drop toward its shoulder. No forcing: the weight of your head does the work.',
    steps: [
      { cue: 'Ear to right shoulder', dur: 2.5, to: pose({ tilt: 26 }), mood: 'open' },
      { cue: 'Hold · breathe', dur: 3.5, hold: true, pulse: { tilt: 3 }, mood: 'closed' },
      { cue: 'Back to center', dur: 2, to: REST, mood: 'open' },
      { cue: 'Ear to left shoulder', dur: 2.5, to: pose({ tilt: -26 }), mood: 'open' },
      { cue: 'Hold · breathe', dur: 3.5, hold: true, pulse: { tilt: -3 }, mood: 'closed' },
      { cue: 'Back to center', dur: 2, to: REST, mood: 'open' },
    ],
  },
  {
    id: 'goalpost', name: 'Chest opener', area: 'Chest', trail: true,
    how: 'Arms out, elbows bent 90° like a goal post. Squeeze your shoulder blades together and lift your chest.',
    steps: [
      { cue: 'Arms to goal post', dur: 2.5, to: pose({ aL: 90, aR: 90, bL: 90, bR: 90 }), mood: 'up' },
      { cue: 'Squeeze · breathe', dur: 3.5, hold: true, pulse: { aL: 6, aR: 6 }, mood: 'happy' },
      { cue: 'Lower slowly', dur: 2.5, to: REST, mood: 'open' },
      { cue: 'Relax', dur: 1, mood: 'closed' },
    ],
  },
  {
    id: 'squat', name: 'Half squat', area: 'Legs', trail: true,
    how: 'Feet hip-width. Sit back as if there were a chair behind you, knees over toes, arms out for balance. Stand tall.',
    steps: [
      { cue: 'Sit back', dur: 2.4, to: pose({ squat: 1, aL: 80, aR: 80, bL: 0, bR: 0 }), mood: 'open' },
      { cue: 'Hold', dur: 2, hold: true, pulse: { squat: 0.08 }, mood: 'happy' },
      { cue: 'Stand tall', dur: 2, to: REST, mood: 'up' },
      { cue: 'Relax', dur: 0.8, mood: 'closed' },
    ],
  },
  {
    id: 'calf', name: 'Calf raises', area: 'Legs', trail: false,
    how: 'Hold your chair if you need to. Rise onto the balls of your feet, pause, lower with control.',
    steps: [
      { cue: 'Up on your toes', dur: 1.3, to: pose({ rise: 18, aL: 14, aR: 14 }), mood: 'up' },
      { cue: 'Pause', dur: 1, hold: true, mood: 'happy' },
      { cue: 'Lower slowly', dur: 1.5, to: REST, mood: 'open' },
      { cue: 'Reset', dur: 0.6, mood: 'open' },
    ],
  },
  {
    id: 'shrug', name: 'Shoulder shrugs', area: 'Neck', trail: false,
    how: 'Lift both shoulders toward your ears, hold for a beat, then let them drop completely.',
    steps: [
      { cue: 'Shoulders up', dur: 1.4, to: pose({ shrug: 16, aL: 4, aR: 4 }), mood: 'up' },
      { cue: 'Hold', dur: 1.2, hold: true, mood: 'happy' },
      { cue: 'Drop', dur: 0.8, to: REST, mood: 'open' },
      { cue: 'Breathe out', dur: 1.2, mood: 'closed' },
    ],
  },
];

/* Shown when the break is over: the coach waves you back to your desk. */
const WAVE = {
  id: 'wave', name: 'Break over', area: '', trail: false,
  how: 'Back at your desk? Start the next focus when you are ready.',
  steps: [
    { cue: 'Back to your desk', dur: 0.45, to: pose({ aR: 135, bR: 55 }), mood: 'happy' },
    { cue: 'Back to your desk', dur: 0.45, to: pose({ aR: 135, bR: 0 }), mood: 'happy' },
  ],
};
