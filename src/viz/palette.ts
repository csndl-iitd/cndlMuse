// Okabe-Ito colorblind-safe categorical palette.
export const OKABE_ITO = {
  black: "#000000",
  orange: "#E69F00",
  skyBlue: "#56B4E9",
  bluishGreen: "#009E73",
  yellow: "#F0E442",
  blue: "#0072B2",
  vermillion: "#D55E00",
  reddishPurple: "#CC79A7",
} as const;

/** Consistent X/Y/Z coloring for accelerometer and gyroscope overlays. */
export const AXIS_COLORS = [OKABE_ITO.blue, OKABE_ITO.vermillion, OKABE_ITO.bluishGreen];

// Okabe-Ito's "black" swatch nearly vanishes against a dark card background (or "yellow"
// against a light one, to a lesser degree) — swap it for a mid-gray that reads on both themes.
const CYCLE = Object.values(OKABE_ITO).map((c) => (c === OKABE_ITO.black ? "#888888" : c));

/** Cycles the Okabe-Ito palette for an arbitrary channel count (EEG up to 8, optical up to 16). */
export function colorForChannel(index: number): string {
  return CYCLE[index % CYCLE.length];
}
