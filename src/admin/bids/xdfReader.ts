/**
 * Binary XDF reader mirroring src/recording/xdf/XdfWriter.ts's exact chunk layout — this app
 * only ever needs to read back files it wrote itself, so this is intentionally narrow (no
 * general-purpose XDF support): FileHeader(1), StreamHeader(2), Samples(3), ClockOffset(4,
 * ignored), Boundary(5, ignored), StreamFooter(6, ignored — sample counts/first/last timestamp
 * are derived from the Samples chunks actually parsed instead of trusted from the footer).
 */

const TAG_FILE_HEADER = 1;
const TAG_STREAM_HEADER = 2;
const TAG_SAMPLES = 3;

export interface XdfStream {
  streamId: number;
  name: string;
  type: string;
  channelCount: number;
  nominalSrateHz: number;
  channelFormat: "float32" | "string";
  channelLabels: string[];
  unit: string | null;
  /** Present for float32 streams (channelCount === 1 for every stream this app writes). */
  times: number[];
  values: number[];
  /** Present for string (Markers) streams instead of values. */
  stringValues: string[];
}

export interface XdfFile {
  createdAtIso: string | null;
  streams: Map<number, XdfStream>;
}

class ByteReader {
  pos = 0;
  constructor(private readonly bytes: Uint8Array) {}

  get done(): boolean {
    return this.pos >= this.bytes.length;
  }

  readBytes(n: number): Uint8Array {
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  readUint8(): number {
    return this.bytes[this.pos++];
  }

  readVarLength(): number {
    const lenOfLen = this.readUint8();
    const chunk = this.readBytes(lenOfLen);
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    if (lenOfLen === 1) return view.getUint8(0);
    if (lenOfLen === 4) return view.getUint32(0, true);
    return Number(view.getBigUint64(0, true));
  }

  readUint32LE(): number {
    const b = this.readBytes(4);
    return new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true);
  }

  readFloat64LE(): number {
    const b = this.readBytes(8);
    return new DataView(b.buffer, b.byteOffset, 8).getFloat64(0, true);
  }

  readFloat32LE(): number {
    const b = this.readBytes(4);
    return new DataView(b.buffer, b.byteOffset, 4).getFloat32(0, true);
  }

  readVarString(): string {
    const len = this.readVarLength();
    const bytes = this.readBytes(len);
    return new TextDecoder().decode(bytes);
  }
}

function textOf(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? unescapeXml(m[1]) : null;
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseStreamHeaderXml(xml: string): {
  name: string;
  type: string;
  channelCount: number;
  nominalSrateHz: number;
  channelFormat: "float32" | "string";
  channelLabels: string[];
  unit: string | null;
} {
  const channelFormat = (textOf(xml, "channel_format") ?? "float32") as "float32" | "string";
  const channelLabels = Array.from(xml.matchAll(/<label>([\s\S]*?)<\/label>/g)).map((m) => unescapeXml(m[1]));
  const unitMatch = xml.match(/<unit>([\s\S]*?)<\/unit>/);
  return {
    name: textOf(xml, "name") ?? "",
    type: textOf(xml, "type") ?? "",
    channelCount: Number(textOf(xml, "channel_count") ?? "1"),
    nominalSrateHz: Number(textOf(xml, "nominal_srate") ?? "0"),
    channelFormat,
    channelLabels,
    unit: unitMatch ? unescapeXml(unitMatch[1]) : null,
  };
}

export function parseXdf(fileBytes: Uint8Array): XdfFile {
  const reader = new ByteReader(fileBytes);
  const magic = new TextDecoder().decode(reader.readBytes(4));
  if (magic !== "XDF:") throw new Error(`Not an XDF file (bad magic: "${magic}")`);

  const streams = new Map<number, XdfStream>();
  let createdAtIso: string | null = null;

  while (!reader.done) {
    const lenOfLen = reader.readUint8();
    const lenBytes = reader.readBytes(lenOfLen);
    const lenView = new DataView(lenBytes.buffer, lenBytes.byteOffset, lenBytes.byteLength);
    const chunkLen = lenOfLen === 1 ? lenView.getUint8(0) : lenOfLen === 4 ? lenView.getUint32(0, true) : Number(lenView.getBigUint64(0, true));
    const tag = reader.readBytes(2);
    const tagNum = new DataView(tag.buffer, tag.byteOffset, 2).getUint16(0, true);
    const contentLen = chunkLen - 2;

    if (tagNum === TAG_FILE_HEADER) {
      const xml = new TextDecoder().decode(reader.readBytes(contentLen));
      createdAtIso = textOf(xml, "created_at");
    } else if (tagNum === TAG_STREAM_HEADER) {
      const streamId = reader.readUint32LE();
      const xml = new TextDecoder().decode(reader.readBytes(contentLen - 4));
      const info = parseStreamHeaderXml(xml);
      streams.set(streamId, {
        streamId,
        ...info,
        times: [],
        values: [],
        stringValues: [],
      });
    } else if (tagNum === TAG_SAMPLES) {
      const chunkEnd = reader.pos + contentLen;
      const streamId = reader.readUint32LE();
      const sampleCount = reader.readVarLength();
      const stream = streams.get(streamId);
      let lastTime: number | null = null;
      for (let i = 0; i < sampleCount; i++) {
        const tsFlag = reader.readUint8();
        if (tsFlag === 8) {
          lastTime = reader.readFloat64LE();
        } else if (lastTime != null && stream) {
          lastTime += 1 / (stream.nominalSrateHz || 1);
        }
        if (!stream) continue;
        if (stream.channelFormat === "string") {
          const value = reader.readVarString();
          stream.stringValues.push(value);
          stream.times.push(lastTime ?? 0);
        } else {
          for (let c = 0; c < stream.channelCount; c++) {
            stream.values.push(reader.readFloat32LE());
          }
          stream.times.push(lastTime ?? 0);
        }
      }
      // Defensive: if a stream's channelCount/format made us misparse, resync to the chunk's
      // declared end rather than let one bad chunk desync everything after it.
      reader.pos = chunkEnd;
    } else {
      reader.readBytes(contentLen);
    }
  }

  return { createdAtIso, streams };
}
