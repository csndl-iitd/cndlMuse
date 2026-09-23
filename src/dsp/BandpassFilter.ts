import { createHighpass, createLowpass, type Biquad } from "./Biquad";

/**
 * Cascaded highpass + lowpass Butterworth biquads approximating a bandpass response.
 * Used to display EEG with slow drift and high-frequency noise removed, without touching
 * the raw values in the ring buffers (recording should still capture the unfiltered signal).
 */
export class BandpassFilter {
  private readonly highpass: Biquad;
  private readonly lowpass: Biquad;

  constructor(sampleRateHz: number, lowCutoffHz = 0.1, highCutoffHz = 40) {
    this.highpass = createHighpass(lowCutoffHz, sampleRateHz);
    this.lowpass = createLowpass(highCutoffHz, sampleRateHz);
  }

  process(x: number): number {
    return this.lowpass.process(this.highpass.process(x));
  }
}
