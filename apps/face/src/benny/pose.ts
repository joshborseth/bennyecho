/** Every number that can move while he sits. All zero (and `pupil` 1) is the golden drawing. */
export interface Pose {
  /** Head: turn right, look up, tilt (degrees), then place (px) and how near it comes. */
  yaw: number; pitch: number; roll: number; hx: number; hy: number; near: number;
  /** Lids 0 open to 1 shut; `joy` makes shut eyes laugh; `squint` lifts the lower lids. Gaze in px, pupils as a factor, `shine` moves the light in his eyes. */
  shutL: number; shutR: number; joy: number; squint: number; gx: number; gy: number; pupil: number; shine: number; big: number;
  browL: number; browR: number; worry: number; nose: number; puff: number; smile: number;
  /** Mouth: how open, and round (-1) to wide (1). */
  open: number; wide: number;
  /** Ears: -1 inwards, 1 outwards; flat 0 to 1. */
  earL: number; earR: number; flatL: number; flatR: number;
  /** Body: breath 0 to 1, up on his toes, squeezed, weight to a side, chest to a side, the whole of him leaning. */
  breath: number; rise: number; squash: number; shift: number; body: number; lean: number;
  tail: number; tip: number;
  /** The arm on the right of the drawing: 0 stands on the floor, 1 is up at his chin. `wave` 1 shows the open paw instead. `armTurn` degrees away from there, `wrist` bends only the paw. */
  arm: number; wave: number; armTurn: number; wrist: number;
  /** The other arm, with the open paw. */
  left: number; leftTurn: number; leftWrist: number;
}
export const rest = (): Pose => ({
  yaw: 0, pitch: 0, roll: 0, hx: 0, hy: 0, near: 0, shutL: 0, shutR: 0, joy: 0, squint: 0, gx: 0, gy: 0, pupil: 1, shine: 0, big: 0, browL: 0, browR: 0, worry: 0, nose: 0, puff: 0, smile: 0,
  open: 0, wide: 0, earL: 0, earR: 0, flatL: 0, flatR: 0, breath: 0, rise: 0, squash: 0, shift: 0, body: 0, lean: 0, tail: 0, tip: 0, arm: 0, wave: 0, armTurn: 0, wrist: 0, left: 0, leftTurn: 0, leftWrist: 0,
});
