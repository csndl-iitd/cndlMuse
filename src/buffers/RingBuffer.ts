/**
 * Fixed-capacity circular buffer of (time, value) pairs. Sized generously enough to
 * hold the largest supported chart time window at the channel's sample rate, so the
 * live view never needs to touch anything slower than a typed-array write.
 */
export class RingBuffer {
  private readonly values: Float32Array;
  private readonly times: Float64Array;
  // Reused across getWindow() calls so the ~30fps redraw loop (times channel count) doesn't
  // allocate two fresh typed arrays per call — that GC pressure is exactly the kind of
  // main-thread stall that can delay BLE notification handling badly enough to look like
  // "streaming stops" during anything else that's also busy, like a scroll-triggered repaint.
  private readonly scratchTimes: Float64Array;
  private readonly scratchValues: Float32Array;
  private writeIndex = 0;
  private filled = 0;

  constructor(private readonly capacity: number) {
    this.values = new Float32Array(capacity);
    this.times = new Float64Array(capacity);
    this.scratchTimes = new Float64Array(capacity);
    this.scratchValues = new Float32Array(capacity);
  }

  push(timeSec: number, value: number): void {
    this.values[this.writeIndex] = value;
    this.times[this.writeIndex] = timeSec;
    this.writeIndex = (this.writeIndex + 1) % this.capacity;
    this.filled = Math.min(this.filled + 1, this.capacity);
  }

  pushMany(timesSec: ArrayLike<number>, values: ArrayLike<number>): void {
    for (let i = 0; i < timesSec.length; i++) this.push(timesSec[i], values[i]);
  }

  get length(): number {
    return this.filled;
  }

  latestTime(): number | null {
    if (this.filled === 0) return null;
    const idx = (this.writeIndex - 1 + this.capacity) % this.capacity;
    return this.times[idx];
  }

  /**
   * Returns samples with time >= sinceSec, in chronological order. The returned views alias
   * this instance's internal scratch buffers and are only valid until the next call to
   * getWindow() on the *same* RingBuffer — every caller here reads the result synchronously
   * within a single animation frame, never stores it, so that's safe.
   */
  getWindow(sinceSec: number): { times: Float64Array; values: Float32Array } {
    const empty = { times: this.scratchTimes.subarray(0, 0), values: this.scratchValues.subarray(0, 0) };
    if (this.filled === 0) return empty;

    const startIndex = (this.writeIndex - this.filled + this.capacity) % this.capacity;

    // Buffer is chronological walking forward from startIndex — find how many leading
    // (oldest) samples fall before the window so only the tail needs to be copied.
    let skip = 0;
    while (skip < this.filled && this.times[(startIndex + skip) % this.capacity] < sinceSec) skip++;
    const count = this.filled - skip;
    if (count === 0) return empty;

    const from = (startIndex + skip) % this.capacity;
    if (from + count <= this.capacity) {
      this.scratchTimes.set(this.times.subarray(from, from + count));
      this.scratchValues.set(this.values.subarray(from, from + count));
    } else {
      const firstPartLen = this.capacity - from;
      this.scratchTimes.set(this.times.subarray(from));
      this.scratchTimes.set(this.times.subarray(0, count - firstPartLen), firstPartLen);
      this.scratchValues.set(this.values.subarray(from));
      this.scratchValues.set(this.values.subarray(0, count - firstPartLen), firstPartLen);
    }

    return { times: this.scratchTimes.subarray(0, count), values: this.scratchValues.subarray(0, count) };
  }
}
