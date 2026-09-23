/**
 * Incremental binary XDF (Extensible Data Format) writer.
 *
 * Implements the chunk types needed for a live, crash-resilient recording: FileHeader (1),
 * StreamHeader (2), Samples (3), ClockOffset (4), Boundary (5), StreamFooter (6).
 *
 * Deliberately decoupled from storage: `sink` is called with each encoded chunk of bytes as
 * it's produced, so this same class can write to an OPFS file in the real app and be exercised
 * against a plain in-memory sink in tests.
 *
 * For streams with a trustworthy nominal_srate (verified against real Muse hardware: EEG's
 * 256Hz holds up), only a batch's first sample is stamped and the rest are implied — a large
 * space saving at EEG sample rates. For streams whose real delivered rate doesn't reliably
 * match any fixed value (Athena's IMU/optical are bandwidth-throttled behind EEG on the BLE
 * link and land well under their spec-sheet rate — confirmed via pyxdf's own effective-rate
 * check on a real recording), every sample gets its own explicit timestamp instead; those
 * streams are declared with nominal_srate=0 (irregular) so nothing downstream tries to
 * interpolate a rate that was never real.
 *
 * Despite everything here coming from a single local clock, ClockOffset chunks are still
 * written (offset always 0) — pyxdf's segmentation logic expects them structurally, and without
 * any it can't reconcile genuine data gaps (e.g. a pause/resume) against a clock model that
 * otherwise defaults to a single unbroken segment.
 */

export type ByteSink = (chunk: Uint8Array) => void;

export interface StreamHeaderInfo {
  streamId: number;
  name: string;
  type: string;
  channelCount: number;
  /** 0 for irregular-rate streams (e.g. markers). */
  nominalSrateHz: number;
  channelFormat: "float32" | "string";
  channelLabels?: string[];
  unit?: string;
}

export interface StreamFooterInfo {
  streamId: number;
  sampleCount: number;
  firstTimestampSec: number | null;
  lastTimestampSec: number | null;
}

const TAG_FILE_HEADER = 1;
const TAG_STREAM_HEADER = 2;
const TAG_SAMPLES = 3;
const TAG_CLOCK_OFFSET = 4;
const TAG_BOUNDARY = 5;
const TAG_STREAM_FOOTER = 6;

// Fixed magic byte sequence from the XDF spec, used by readers to recognize/resync on a
// truncated or corrupted file.
const BOUNDARY_UUID = Uint8Array.of(
  0x43, 0xa5, 0x69, 0x92, 0x1e, 0x11, 0x48, 0x91, 0xb2, 0x86, 0x0f, 0x42, 0x11, 0x35, 0x02, 0x1e,
);

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** XDF's variable-length integer encoding, reused for both chunk lengths and string lengths. */
function encodeVarLength(len: number): Uint8Array {
  if (len <= 0xff) {
    return Uint8Array.of(len);
  }
  if (len <= 0xffffffff) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, len, true);
    return bytes;
  }
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(len), true);
  return bytes;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function encodeVarString(value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value);
  const lengthBytes = encodeVarLength(bytes.length);
  // Same two-part form as everywhere else: a 1-byte "how many bytes is the length field"
  // indicator, then the length field itself — without it a reader can't tell whether what
  // follows is a 1/4/8-byte length.
  return concatBytes([Uint8Array.of(lengthBytes.length), lengthBytes, bytes]);
}

export class XdfWriter {
  constructor(private readonly sink: ByteSink) {}

  writeMagic(): void {
    this.sink(new TextEncoder().encode("XDF:"));
  }

  private writeChunk(tag: number, content: Uint8Array): void {
    const len = content.length + 2; // +2 for the tag field itself
    const lengthBytes = encodeVarLength(len);
    const header = new Uint8Array(1 + lengthBytes.length + 2);
    header[0] = lengthBytes.length;
    header.set(lengthBytes, 1);
    new DataView(header.buffer).setUint16(1 + lengthBytes.length, tag, true);
    this.sink(header);
    this.sink(content);
  }

  writeFileHeader(createdAtIso: string): void {
    const xml = `<?xml version="1.0"?><info><version>1.0</version><created_at>${escapeXml(createdAtIso)}</created_at></info>`;
    this.writeChunk(TAG_FILE_HEADER, new TextEncoder().encode(xml));
  }

  writeStreamHeader(info: StreamHeaderInfo): void {
    const channelsXml = (info.channelLabels ?? [])
      .map((label) => `<channel><label>${escapeXml(label)}</label>${info.unit ? `<unit>${escapeXml(info.unit)}</unit>` : ""}</channel>`)
      .join("");
    const xml =
      `<?xml version="1.0"?><info>` +
      `<name>${escapeXml(info.name)}</name>` +
      `<type>${escapeXml(info.type)}</type>` +
      `<channel_count>${info.channelCount}</channel_count>` +
      `<nominal_srate>${info.nominalSrateHz}</nominal_srate>` +
      `<channel_format>${info.channelFormat}</channel_format>` +
      `<desc><channels>${channelsXml}</channels></desc>` +
      `</info>`;
    const xmlBytes = new TextEncoder().encode(xml);
    const body = new Uint8Array(4 + xmlBytes.length);
    new DataView(body.buffer).setUint32(0, info.streamId, true);
    body.set(xmlBytes, 4);
    this.writeChunk(TAG_STREAM_HEADER, body);
  }

  /**
   * Writes one batch of samples for a single float32 stream.
   *
   * If `irregular` is false, only `timesSec[0]` is stamped and later samples are implied by
   * the stream's nominal_srate — valid only when that rate is genuinely accurate (EEG). If
   * `irregular` is true (the stream's nominal_srate is declared 0), every sample gets its own
   * explicit timestamp, since there's no reliable rate for a reader to interpolate from.
   */
  writeFloatSamples(
    streamId: number,
    timesSec: ArrayLike<number>,
    values: ArrayLike<number>,
    channelCount: number,
    irregular: boolean,
  ): void {
    const sampleCount = timesSec.length;
    if (sampleCount === 0) return;

    const parts: Uint8Array[] = [];
    const streamIdBytes = new Uint8Array(4);
    new DataView(streamIdBytes.buffer).setUint32(0, streamId, true);
    parts.push(streamIdBytes);

    const countBytes = encodeVarLength(sampleCount);
    parts.push(Uint8Array.of(countBytes.length), countBytes);

    for (let i = 0; i < sampleCount; i++) {
      if (i === 0 || irregular) {
        const ts = new Uint8Array(9);
        ts[0] = 8;
        new DataView(ts.buffer).setFloat64(1, timesSec[i], true);
        parts.push(ts);
      } else {
        parts.push(Uint8Array.of(0));
      }
      const row = new Uint8Array(4 * channelCount);
      const view = new DataView(row.buffer);
      for (let c = 0; c < channelCount; c++) {
        view.setFloat32(c * 4, values[i * channelCount + c], true);
      }
      parts.push(row);
    }

    this.writeChunk(TAG_SAMPLES, concatBytes(parts));
  }

  /** Offset is always 0 here (single local clock everywhere), but the chunk still needs to
   * exist — see the class doc comment for why. */
  writeClockOffset(streamId: number, collectionTimeSec: number, offsetValueSec: number): void {
    const body = new Uint8Array(4 + 8 + 8);
    const view = new DataView(body.buffer);
    view.setUint32(0, streamId, true);
    view.setFloat64(4, collectionTimeSec, true);
    view.setFloat64(12, offsetValueSec, true);
    this.writeChunk(TAG_CLOCK_OFFSET, body);
  }

  /** Markers are irregular-rate string samples — every one gets an explicit timestamp. */
  writeStringSample(streamId: number, atSec: number, value: string): void {
    const streamIdBytes = new Uint8Array(4);
    new DataView(streamIdBytes.buffer).setUint32(0, streamId, true);

    const ts = new Uint8Array(9);
    ts[0] = 8;
    new DataView(ts.buffer).setFloat64(1, atSec, true);

    const valueBytes = encodeVarString(value);

    this.writeChunk(TAG_SAMPLES, concatBytes([streamIdBytes, Uint8Array.of(1), Uint8Array.of(1), ts, valueBytes]));
  }

  /** Written periodically (and at pause/resume) so a file truncated by a crash is still
   * parseable up to the last boundary. */
  writeBoundary(): void {
    this.writeChunk(TAG_BOUNDARY, BOUNDARY_UUID);
  }

  writeStreamFooter(info: StreamFooterInfo): void {
    const xml =
      `<?xml version="1.0"?><info>` +
      `<first_timestamp>${info.firstTimestampSec ?? ""}</first_timestamp>` +
      `<last_timestamp>${info.lastTimestampSec ?? ""}</last_timestamp>` +
      `<sample_count>${info.sampleCount}</sample_count>` +
      `</info>`;
    const xmlBytes = new TextEncoder().encode(xml);
    const body = new Uint8Array(4 + xmlBytes.length);
    new DataView(body.buffer).setUint32(0, info.streamId, true);
    body.set(xmlBytes, 4);
    this.writeChunk(TAG_STREAM_FOOTER, body);
  }
}
