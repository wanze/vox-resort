// Continues crowd.ts's RESTING, which the crowd itself sets; these are only ever drawn.
export const DRAWN_POSE = {
  swim: 4,
  wade: 5,
  hop: 6,
  cheer: 7,
  jog: 8,
  strike: 9,
  reach: 10,
  selfie: 11,
  photo: 12,
  // On the ground or along a lounger, legs out in front: RESTING.sitting hangs them off a seat.
  sitFlat: 13,
  // Sat as RESTING.sitting, but on a moving slide or boat, so the hands do not sip.
  ride: 14,
  // Both forearms forward and meeting, for the end of a show.
  clap: 15,
  // Down on the knees, one hand out low to a dog.
  pet: 16,
} as const;

// Short of 1, so the shader's floor still reads the code the progress was added to.
export const poseWith = (code: number, progress: number): number =>
  code + Math.min(Math.max(progress, 0), 0.999);

// What RESTING.standing's progress carries, in quarters as TALK does for sitting: standing with
// the party, already turned to them, or in line or alone with time to kill; or under an umbrella.
export const STANDING = { still: 0, idle: 1, talking: 2, umbrella: 3 } as const;

// What RESTING.none's progress carries, in the same quarters, for a walker in the rain.
export const WALK = { plain: 0, umbrella: 1, shielding: 2 } as const;

// Radians up and forward the umbrella arm is held, still: the canopy is put where this leaves
// the hand, so the shader and the crowd field must agree on it.
export const UMBRELLA_ARM = 0.78 * Math.PI;
