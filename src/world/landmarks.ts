/**
 * Landmarks: things that stand in one place on a map and can be picked, moved and turned in the editor, which keeps
 * them in the map's landmarks.json; without the file they are where they were first put. To add a kind, give it an
 * entry in LANDMARK_KINDS and have the game build it. No three.js here: the editor uses this too.
 */
export interface Landmark {
  kind: string; // a key of LANDMARK_KINDS
  x: number; // map metres: x east, z south
  z: number;
  dir: number; // the way it faces, in degrees clockwise from north (the ferris wheel: the way a rider faces on getting in)
  height?: number; // real height in metres, where OpenStreetMap has it
}

/** What each kind is called, and how many metres across it is drawn in the editor. */
export const LANDMARK_KINDS: Record<string, { name: string; span: number }> = {
  wheel: { name: '観覧車', span: 96 },
};

/** Radius of the wheel drawn for a real one `height` m tall: Minato Mirai's (112 m, and any of unknown height) is 48. */
export const wheelRadius = (height?: number) => (height ? Math.max(10, Math.min(60, (height * 48) / 112)) : 48);

/** The maps that have landmarks to begin with (the ferris wheel of Minato Mirai). */
export const LANDMARKS: Record<string, Landmark[]> = { p3546287_13964143: [{ kind: 'wheel', x: -423, z: 833, dir: 315 }] };
