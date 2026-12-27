/** Roads given a lane count in the editor (map.json edge element 9: lanes each way, 0 = as imported). */
export const LANE = 3.1; // metres
export const SHOULDER = 0.6; // beyond the outer lanes, each side

/** Width of a road with `n` lanes each way; a one-way road has just the one way. */
export const laneWidth = (n: number, oneway: boolean) => (oneway ? n : n * 2) * LANE + SHOULDER * 2;
