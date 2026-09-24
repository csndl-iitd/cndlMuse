/**
 * Minimal EDF (European Data Format) writer, EEG channels only — see BIDS spec §"Continuous
 * recordings" for why EDF is the target: it's the most broadly supported of BIDS-EEG's allowed
 * formats (EDF, BrainVision, EEGLAB, FIF). Deliberately plain EDF, not EDF+: our recordings
 * don't need EDF+'s annotation channel since BIDS keeps events in a separate *_events.tsv file
 * anyway.
 *
 * Records the whole session as one continuous span of fixed-duration (1s) data records,
 * resampling each channel's real (timestamp, value) samples onto that fixed 256Hz/record grid
 * by nearest-timestamp — a pause/resume gap just reads as a flat run of zeros in the EDF, which
 * is fine here since the precise gap boundaries are already captured exactly in events.tsv;
 * this file only needs to carry the continuous-signal data.
 */

export interface EdfChannel {
  label: string;
  unit: string;
  sampleRateHz: number;
  /** Epoch seconds, ascending. */
  times: Float64Array;
  values: Float32Array;
}

const RECORD_DURATION_SEC = 1;

function padField(value: string, width: number): Uint8Array {
  const truncated = value.slice(0, width).padEnd(width, " ");
  return new TextEncoder().encode(truncated);
}

function numField(value: number, width: number): Uint8Array {
  return padField(String(value), width);
}

/** Nearest-sample lookup into a channel's ascending times array for a target time, within a
 *  small tolerance (half a sample period) — returns null (silence) outside that tolerance. */
function nearestValue(channel: EdfChannel, targetSec: number, toleranceSec: number, cursor: { i: number }): number | null {
  const { times, values } = channel;
  while (cursor.i + 1 < times.length && times[cursor.i + 1] <= targetSec) cursor.i++;
  const i = cursor.i;
  if (i >= times.length) return null;
  const candidates = [i, i + 1].filter((idx) => idx < times.length);
  let best: number | null = null;
  let bestDist = Infinity;
  for (const idx of candidates) {
    const dist = Math.abs(times[idx] - targetSec);
    if (dist < bestDist) {
      bestDist = dist;
      best = idx;
    }
  }
  if (best == null || bestDist > toleranceSec) return null;
  return values[best];
}

export function writeEdf(channels: EdfChannel[], startEpochSec: number, endEpochSec: number): Uint8Array {
  const ns = channels.length;
  const durationSec = Math.max(RECORD_DURATION_SEC, Math.ceil(endEpochSec - startEpochSec));
  const numRecords = Math.ceil(durationSec / RECORD_DURATION_SEC);

  // Per-channel physical range (µV) and digital scaling — computed from the real data so the
  // 16-bit digital range isn't wasted on values that never occur.
  const ranges = channels.map((ch) => {
    let min = Infinity;
    let max = -Infinity;
    for (const v of ch.values) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
      min = -1;
      max = 1;
    }
    // A little headroom so genuine extremes don't clip against the digital range's edge.
    const pad = (max - min) * 0.05 || 1;
    return { physMin: min - pad, physMax: max + pad };
  });
  const digMin = -32768;
  const digMax = 32767;

  const samplesPerRecord = channels.map((ch) => Math.round(ch.sampleRateHz * RECORD_DURATION_SEC));

  const headerBytesLen = 256 + ns * 256;
  const dataBytesLen = numRecords * samplesPerRecord.reduce((a, b) => a + b, 0) * 2;
  const out = new Uint8Array(headerBytesLen + dataBytesLen);
  let offset = 0;
  const write = (bytes: Uint8Array) => {
    out.set(bytes, offset);
    offset += bytes.length;
  };

  const start = new Date(startEpochSec * 1000);
  const pad2 = (n: number) => String(n).padStart(2, "0");

  write(padField("0", 8));
  write(padField("X X X X", 80)); // patient id — anonymized; identity lives in Firestore, not the EDF
  write(padField(`Startdate ${start.toISOString()}`, 80));
  write(padField(`${pad2(start.getDate())}.${pad2(start.getMonth() + 1)}.${pad2(start.getFullYear() % 100)}`, 8));
  write(padField(`${pad2(start.getHours())}.${pad2(start.getMinutes())}.${pad2(start.getSeconds())}`, 8));
  write(numField(headerBytesLen, 8));
  write(padField("", 44));
  write(numField(numRecords, 8));
  write(numField(RECORD_DURATION_SEC, 8));
  write(padField(String(ns), 4));

  for (const ch of channels) write(padField(ch.label, 16));
  for (const _ch of channels) write(padField("AgAgCl electrode", 80));
  for (const ch of channels) write(padField(ch.unit, 8));
  for (const r of ranges) write(padField(r.physMin.toFixed(3), 8));
  for (const r of ranges) write(padField(r.physMax.toFixed(3), 8));
  for (const _ch of channels) write(numField(digMin, 8));
  for (const _ch of channels) write(numField(digMax, 8));
  for (const _ch of channels) write(padField("HP:0.1Hz LP:40Hz", 80));
  for (const n of samplesPerRecord) write(numField(n, 8));
  for (const _ch of channels) write(padField("", 32));

  const cursors = channels.map(() => ({ i: 0 }));
  const view = new DataView(out.buffer);
  for (let record = 0; record < numRecords; record++) {
    for (let c = 0; c < ns; c++) {
      const ch = channels[c];
      const { physMin, physMax } = ranges[c];
      const n = samplesPerRecord[c];
      const dt = RECORD_DURATION_SEC / n;
      const tolerance = dt; // within one sample period counts as "the same slot"
      for (let s = 0; s < n; s++) {
        const targetSec = startEpochSec + record * RECORD_DURATION_SEC + s * dt;
        const physical = nearestValue(ch, targetSec, tolerance, cursors[c]) ?? 0;
        const clamped = Math.min(physMax, Math.max(physMin, physical));
        const digital = Math.round(((clamped - physMin) / (physMax - physMin)) * (digMax - digMin) + digMin);
        view.setInt16(offset, digital, true);
        offset += 2;
      }
    }
  }

  return out;
}
