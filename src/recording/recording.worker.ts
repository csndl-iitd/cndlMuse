/**
 * Owns the OPFS file and does all binary XDF writing. Runs in a dedicated worker because
 * `createSyncAccessHandle()` (the only OPFS primitive that can `flush()` without `close()`,
 * i.e. the thing that actually makes this crash-resilient) only exists in worker scope.
 *
 * Every timestamp written into the file — samples, markers, clock offsets, stream footers —
 * is relative to the recording's own start (t=0), not raw epoch time: that's the LSL/XDF
 * convention (an arbitrary-but-fixed per-recording reference, not wall-clock time), it keeps
 * the numbers small and readable, and it avoids epoch-scale floats eating into float64's usable
 * precision. The FileHeader's created_at carries the one absolute timestamp everything else is
 * relative to. Callers still hand over absolute epoch seconds (the same clock used everywhere
 * else in the app) — the conversion happens once, centrally, here.
 */
import { XdfWriter } from "./xdf/XdfWriter";
import type { MainToWorkerMessage, RecordingStartInfo, StreamPlan, WorkerToMainMessage } from "./types";

interface StreamTrackingState {
  plan: StreamPlan;
  sampleCount: number;
  firstTimestampSec: number | null;
  lastTimestampSec: number | null;
}

let accessHandle: FileSystemSyncAccessHandle | null = null;
let writeOffset = 0;
let writer: XdfWriter | null = null;
let streams = new Map<number, StreamTrackingState>();
let flushTimer: ReturnType<typeof setInterval> | null = null;
let paused = false;
/** Epoch seconds for this recording's t=0 — every incoming absolute timestamp is converted to
 * recording-relative seconds by subtracting this before it's written anywhere in the file. */
let startEpochSec = 0;

// Independent second file for raw webcam webm chunks. Deliberately not muxed into the XDF
// container (XDF doesn't model video) — a sibling file, opened/closed on its own schedule
// since webcam can be toggled on/off independently of the XDF recording itself.
let webcamAccessHandle: FileSystemSyncAccessHandle | null = null;
let webcamWriteOffset = 0;
let webcamFileName: string | null = null;

const FLUSH_INTERVAL_MS = 250;
const CLOCK_OFFSET_INTERVAL_MS = 20_000;
let msSinceLastClockOffset = 0;

function post(message: WorkerToMainMessage): void {
  postMessage(message);
}

function sinkToFile(chunk: Uint8Array): void {
  if (!accessHandle) return;
  accessHandle.write(chunk, { at: writeOffset });
  writeOffset += chunk.byteLength;
}

/** Offset is always 0 (single local clock) — see XdfWriter's doc comment for why these still
 * need to exist. Written at stream start, at every pause/resume, and periodically thereafter
 * so pyxdf's segmentation can reconcile real data gaps against a clock model. */
function writeClockOffsetsForAllStreams(): void {
  if (!writer) return;
  const nowRelSec = Date.now() / 1000 - startEpochSec;
  for (const streamId of streams.keys()) {
    writer.writeClockOffset(streamId, nowRelSec, 0);
  }
}

async function handleStart(info: RecordingStartInfo): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle("recordings", { create: true });
  const fileHandle = await dir.getFileHandle(info.sessionFileName, { create: true });
  accessHandle = await fileHandle.createSyncAccessHandle();
  accessHandle.truncate(0);
  writeOffset = 0;
  paused = false;
  startEpochSec = info.startEpochSec;

  writer = new XdfWriter(sinkToFile);
  writer.writeMagic();
  writer.writeFileHeader(info.createdAtIso);

  streams = new Map();
  for (const plan of info.streams) {
    writer.writeStreamHeader(plan);
    streams.set(plan.streamId, { plan, sampleCount: 0, firstTimestampSec: null, lastTimestampSec: null });
  }
  writeClockOffsetsForAllStreams();
  msSinceLastClockOffset = 0;
  accessHandle.flush();

  flushTimer = setInterval(() => {
    try {
      accessHandle?.flush();
      webcamAccessHandle?.flush();
    } catch {
      // transient — next tick retries
    }
    msSinceLastClockOffset += FLUSH_INTERVAL_MS;
    if (msSinceLastClockOffset >= CLOCK_OFFSET_INTERVAL_MS) {
      msSinceLastClockOffset = 0;
      writeClockOffsetsForAllStreams();
    }
  }, FLUSH_INTERVAL_MS);

  post({ type: "started" });
}

async function handleWebcamStart(fileName: string): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle("recordings", { create: true });
  const fileHandle = await dir.getFileHandle(fileName, { create: true });
  webcamAccessHandle = await fileHandle.createSyncAccessHandle();
  webcamAccessHandle.truncate(0);
  webcamWriteOffset = 0;
  webcamFileName = fileName;
  post({ type: "webcamStarted" });
}

function handleWebcamChunk(data: ArrayBuffer): void {
  if (!webcamAccessHandle) return;
  webcamAccessHandle.write(new Uint8Array(data), { at: webcamWriteOffset });
  webcamWriteOffset += data.byteLength;
}

function handleWebcamStop(): void {
  if (!webcamAccessHandle || !webcamFileName) return;
  webcamAccessHandle.flush();
  const sizeBytes = webcamAccessHandle.getSize();
  webcamAccessHandle.close();
  const fileName = webcamFileName;
  webcamAccessHandle = null;
  webcamWriteOffset = 0;
  webcamFileName = null;
  post({ type: "webcamStopped", fileName, sizeBytes });
}

function trackSample(streamId: number, count: number, firstT: number, lastT: number): void {
  const s = streams.get(streamId);
  if (!s) return;
  s.sampleCount += count;
  if (s.firstTimestampSec === null) s.firstTimestampSec = firstT;
  s.lastTimestampSec = lastT;
}

function handleSamples(streamId: number, timesSec: Float64Array, values: Float32Array, channelCount: number): void {
  if (!writer || paused || timesSec.length === 0) return;
  const relTimesSec = new Float64Array(timesSec.length);
  for (let i = 0; i < timesSec.length; i++) relTimesSec[i] = timesSec[i] - startEpochSec;
  const irregular = streams.get(streamId)?.plan.nominalSrateHz === 0;
  writer.writeFloatSamples(streamId, relTimesSec, values, channelCount, irregular);
  trackSample(streamId, relTimesSec.length, relTimesSec[0], relTimesSec[relTimesSec.length - 1]);
}

function handleMarker(streamId: number, atSec: number, label: string): void {
  if (!writer || paused) return;
  const relAtSec = atSec - startEpochSec;
  writer.writeStringSample(streamId, relAtSec, label);
  trackSample(streamId, 1, relAtSec, relAtSec);
}

function handlePause(): void {
  if (!writer) return;
  paused = true;
  writer.writeBoundary();
  writeClockOffsetsForAllStreams();
  accessHandle?.flush();
}

function handleResume(): void {
  if (!writer) return;
  paused = false;
  writer.writeBoundary();
  writeClockOffsetsForAllStreams();
}

function handleStop(): void {
  if (!writer || !accessHandle) return;

  // Defensive: normally the caller stops webcam capture (and gets its own webcamStopped
  // reply) before stopping the XDF recording, but don't leave an OPFS handle dangling open
  // if it didn't.
  if (webcamAccessHandle) {
    handleWebcamStop();
  }

  for (const s of streams.values()) {
    writer.writeStreamFooter({
      streamId: s.plan.streamId,
      sampleCount: s.sampleCount,
      firstTimestampSec: s.firstTimestampSec,
      lastTimestampSec: s.lastTimestampSec,
    });
  }
  accessHandle.flush();
  const sizeBytes = accessHandle.getSize();
  accessHandle.close();

  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }

  accessHandle = null;
  writer = null;
  writeOffset = 0;
  streams = new Map();
  paused = false;

  post({ type: "stopped", fileName: currentFileName!, sizeBytes });
  currentFileName = null;
}

// Tracked separately from the writer state above purely so handleStop can still report which
// file it just finished after clearing everything else.
let currentFileName: string | null = null;

onmessage = (event: MessageEvent<MainToWorkerMessage>) => {
  const msg = event.data;
  (async () => {
    try {
      switch (msg.type) {
        case "start":
          currentFileName = msg.info.sessionFileName;
          await handleStart(msg.info);
          break;
        case "samples":
          handleSamples(msg.streamId, msg.timesSec, msg.values, msg.channelCount);
          break;
        case "marker":
          handleMarker(msg.streamId, msg.atSec, msg.label);
          break;
        case "pause":
          handlePause();
          break;
        case "resume":
          handleResume();
          break;
        case "stop":
          handleStop();
          break;
        case "webcamStart":
          await handleWebcamStart(msg.fileName);
          break;
        case "webcamChunk":
          handleWebcamChunk(msg.data);
          break;
        case "webcamStop":
          handleWebcamStop();
          break;
      }
    } catch (err) {
      post({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
  })();
};
