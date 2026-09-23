/**
 * A single second-order IIR section (RBJ Audio EQ Cookbook formulas), Direct Form I.
 * Stateful: `process()` filters one sample at a time from a continuous stream, so it can
 * run on live data without the windowing artifacts a batch/offline filter would produce
 * every time the visible chart window shifts.
 */
export class Biquad {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(
    private readonly b0: number,
    private readonly b1: number,
    private readonly b2: number,
    private readonly a1: number,
    private readonly a2: number,
  ) {}

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const SQRT2_INV = Math.SQRT1_2; // Q for a maximally-flat (Butterworth) single-stage biquad

export function createHighpass(cutoffHz: number, sampleRateHz: number, q = SQRT2_INV): Biquad {
  const w0 = (2 * Math.PI * cutoffHz) / sampleRateHz;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);

  const a0 = 1 + alpha;
  const b0 = (1 + cosW0) / 2 / a0;
  const b1 = -(1 + cosW0) / a0;
  const b2 = (1 + cosW0) / 2 / a0;
  const a1 = (-2 * cosW0) / a0;
  const a2 = (1 - alpha) / a0;
  return new Biquad(b0, b1, b2, a1, a2);
}

export function createLowpass(cutoffHz: number, sampleRateHz: number, q = SQRT2_INV): Biquad {
  const w0 = (2 * Math.PI * cutoffHz) / sampleRateHz;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);

  const a0 = 1 + alpha;
  const b0 = (1 - cosW0) / 2 / a0;
  const b1 = (1 - cosW0) / a0;
  const b2 = (1 - cosW0) / 2 / a0;
  const a1 = (-2 * cosW0) / a0;
  const a2 = (1 - alpha) / a0;
  return new Biquad(b0, b1, b2, a1, a2);
}
