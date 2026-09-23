import type { MuseDeviceManager, RawSampleEvent } from "../device/MuseDeviceManager";
import { MOTION_AXIS_LABELS, NOMINAL_RATE_HZ } from "../device/types";
import { relTimeNow } from "../triggers/relTimeNow";
import type { TriggerBus } from "../triggers/TriggerBus";
import type { WebcamController } from "../webcam/WebcamController";
import { deleteOpfsRecording, readOpfsRecording } from "./opfsFiles";
import { clearRecoveryPointer, getRecoveryPointer, setRecoveryPointer, type RecoveryPointer } from "./recoveryStore";
import type { MainToWorkerMessage, RecordingStartInfo, StreamPlan, WorkerToMainMessage } from "./types";

export type RecordingState = "idle" | "starting" | "recording" | "paused" | "stopping";

export interface RecordingStatus {
  state: RecordingState;
  fileName: string | null;
  webcamFileName: string | null;
  startedAtSec: number | null;
  error: string | null;
}

export interface StoppedRecording {
  fileName: string;
  sizeBytes: number;
  webcamFileName?: string;
  webcamSizeBytes?: number;
}

type Unsubscribe = () => void;

function streamKey(group: string, channel: number): string {
  return `${group}:${channel}`;
}

function pickWebcamMimeType(): string {
  const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  for (const c of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}

function webcamFileNameFor(xdfFileName: string): string {
  return xdfFileName.replace(/\.xdf$/i, "") + "_webcam.webm";
}

export class RecordingController {
  private worker: Worker | null = null;
  private state: RecordingState = "idle";
  private fileName: string | null = null;
  private webcamFileName: string | null = null;
  private startedAtSec: number | null = null;
  private error: string | null = null;

  private streamIdByKey = new Map<string, number>();
  private markerStreamId = 0;

  private rawUnsub: Unsubscribe | null = null;
  private triggerUnsub: Unsubscribe | null = null;
  private webcamEnabledUnsub: Unsubscribe | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  /** Chains webcam chunk sends so out-of-order blob->arrayBuffer resolution can never reorder
   * bytes written to the file — cheap insurance at a ~1/sec chunk rate. */
  private webcamChunkChain: Promise<void> = Promise.resolve();

  private statusListeners = new Set<(status: RecordingStatus) => void>();

  private resolveStart: (() => void) | null = null;
  private resolveStop: ((info: { fileName: string; sizeBytes: number }) => void) | null = null;
  private resolveWebcamStart: (() => void) | null = null;
  private resolveWebcamStop: ((info: { fileName: string; sizeBytes: number }) => void) | null = null;

  constructor(
    private readonly device: MuseDeviceManager,
    private readonly bus: TriggerBus,
    private readonly webcam: WebcamController,
  ) {}

  getStatus(): RecordingStatus {
    return {
      state: this.state,
      fileName: this.fileName,
      webcamFileName: this.webcamFileName,
      startedAtSec: this.startedAtSec,
      error: this.error,
    };
  }

  onStatusChange(fn: (status: RecordingStatus) => void): Unsubscribe {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  private emitStatus(): void {
    const status = this.getStatus();
    for (const fn of this.statusListeners) fn(status);
  }

  async start(fileName: string): Promise<void> {
    if (this.state !== "idle") return;
    if (this.device.state !== "streaming") {
      this.error = "Connect and start streaming before recording.";
      this.emitStatus();
      return;
    }

    this.state = "starting";
    this.error = null;
    this.emitStatus();

    const streams: StreamPlan[] = [];
    this.streamIdByKey.clear();
    let nextId = 1;

    this.device.eegChannelLabels.forEach((label, ch) => {
      const id = nextId++;
      this.streamIdByKey.set(streamKey("eeg", ch), id);
      streams.push({
        streamId: id,
        name: `EEG_${label}`,
        type: "EEG",
        channelCount: 1,
        nominalSrateHz: NOMINAL_RATE_HZ.eeg,
        channelFormat: "float32",
        channelLabels: [label],
        unit: "microvolts",
      });
    });
    // ACC/GYRO/PPG declare nominal_srate=0 (irregular) rather than their spec-sheet rate:
    // on real Athena hardware these are bandwidth-throttled behind EEG on the BLE link and
    // land well under NOMINAL_RATE_HZ once actually measured (confirmed via pyxdf's own
    // effective-rate check), whereas EEG's 256Hz does hold up. Declaring a rate we can't
    // guarantee just to have "a number" there is worse than being honest that it's irregular —
    // every sample gets an explicit timestamp regardless, so nothing depends on this for
    // correctness, only for whether a reader trusts the stated rate.
    MOTION_AXIS_LABELS.forEach((label, ch) => {
      const id = nextId++;
      this.streamIdByKey.set(streamKey("acc", ch), id);
      streams.push({
        streamId: id,
        name: `ACC_${label}`,
        type: "Accelerometer",
        channelCount: 1,
        nominalSrateHz: 0,
        channelFormat: "float32",
        channelLabels: [label],
        unit: "g",
      });
    });
    MOTION_AXIS_LABELS.forEach((label, ch) => {
      const id = nextId++;
      this.streamIdByKey.set(streamKey("gyro", ch), id);
      streams.push({
        streamId: id,
        name: `GYRO_${label}`,
        type: "Gyroscope",
        channelCount: 1,
        nominalSrateHz: 0,
        channelFormat: "float32",
        channelLabels: [label],
        unit: "degrees_per_second",
      });
    });
    this.device.opticalChannelLabels.forEach((label, ch) => {
      const id = nextId++;
      this.streamIdByKey.set(streamKey("ppg", ch), id);
      streams.push({
        streamId: id,
        name: `PPG_${label}`,
        type: "Optical",
        channelCount: 1,
        nominalSrateHz: 0,
        channelFormat: "float32",
        channelLabels: [label],
      });
    });

    this.markerStreamId = nextId++;
    streams.push({
      streamId: this.markerStreamId,
      name: "Markers",
      type: "Markers",
      channelCount: 1,
      nominalSrateHz: 0,
      channelFormat: "string",
    });

    // Both derived from the same instant: startEpochSec is the file's t=0 for every relative
    // timestamp the worker writes, createdAtIso is that same instant in absolute terms for the
    // FileHeader. Capturing them separately (even a few ms apart, e.g. after awaiting the
    // worker's ack) would make the file's "t=0" and its stated absolute start time disagree.
    const startEpochMs = Date.now();
    const startEpochSec = startEpochMs / 1000;
    const createdAtIso = new Date(startEpochMs).toISOString();
    const info: RecordingStartInfo = { sessionFileName: fileName, createdAtIso, startEpochSec, streams };

    this.worker = new Worker(new URL("./recording.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<WorkerToMainMessage>) => this.handleWorkerMessage(event.data);

    await setRecoveryPointer({ fileName, startedAtIso: createdAtIso });

    const startPromise = new Promise<void>((resolve) => {
      this.resolveStart = resolve;
    });
    this.postToWorker({ type: "start", info });
    await startPromise;

    this.fileName = fileName;
    this.startedAtSec = startEpochSec;
    this.state = "recording";
    this.emitStatus();

    this.rawUnsub = this.device.onRawSample((event) => this.handleRawSample(event));
    this.triggerUnsub = this.bus.onTrigger((trigger) => {
      if (this.state !== "recording") return;
      this.postToWorker({
        type: "marker",
        streamId: this.markerStreamId,
        atSec: trigger.absTimeMs / 1000,
        label: trigger.label,
      });
    });

    // Emitted once triggerUnsub is live so this lands in the XDF marker stream too, right at t≈0.
    this.bus.emit("recording_started", "system", relTimeNow(this.device));

    // Webcam capture follows the preview toggle, not the other way round: if it's already on
    // when recording starts, capture begins immediately; if toggled on/off mid-recording,
    // capture starts/stops from that point rather than requiring the toggle to be set in
    // advance.
    this.webcamEnabledUnsub = this.webcam.onEnabledChange((enabled) => {
      if (enabled) void this.startWebcamCapture();
      else void this.stopWebcamCapture();
    });
    if (this.webcam.isEnabled) {
      await this.startWebcamCapture();
    }
  }

  pause(): void {
    if (this.state !== "recording") return;
    // Emitted while still "recording" (and before the "pause" worker message) so it lands in
    // the XDF marker stream right at the pause boundary, ordered ahead of the pause itself.
    this.bus.emit("recording_paused", "system", relTimeNow(this.device));
    this.postToWorker({ type: "pause" });
    // Webcam deliberately keeps rolling through an XDF pause rather than pausing in lockstep:
    // MediaRecorder.pause()/resume() is documented to sometimes introduce a timecode
    // discontinuity at the resume point that Chrome's own <video> tolerates but stricter
    // demuxers (VLC, ffmpeg, media servers) can choke on, making the file appear to end at
    // the pause even though the bytes are all there. Simplest fix is to not depend on that
    // behavior at all — continuous webcam footage through a brief pause is arguably more
    // useful anyway (you can still see what the subject was doing).
    this.state = "paused";
    this.emitStatus();
  }

  resume(): void {
    if (this.state !== "paused") return;
    this.postToWorker({ type: "resume" });
    this.state = "recording";
    this.emitStatus();
    // Emitted after the "resume" worker message and after state flips back to "recording" so
    // the marker is ordered after (and written by) the now-unpaused worker.
    this.bus.emit("recording_resumed", "system", relTimeNow(this.device));
  }

  async stop(): Promise<StoppedRecording | null> {
    if (this.state !== "recording" && this.state !== "paused") return null;
    // Emitted before triggerUnsub is torn down: if we're currently "recording" (not paused)
    // this still lands in the XDF marker stream; either way it reaches the on-screen log.
    this.bus.emit("recording_stopped", "system", relTimeNow(this.device));
    this.state = "stopping";
    this.emitStatus();

    this.rawUnsub?.();
    this.rawUnsub = null;
    this.triggerUnsub?.();
    this.triggerUnsub = null;
    this.webcamEnabledUnsub?.();
    this.webcamEnabledUnsub = null;

    const webcamResult = await this.stopWebcamCapture();

    const stopPromise = new Promise<{ fileName: string; sizeBytes: number }>((resolve) => {
      this.resolveStop = resolve;
    });
    this.postToWorker({ type: "stop" });
    const result = await stopPromise;

    this.worker?.terminate();
    this.worker = null;
    await clearRecoveryPointer();

    this.state = "idle";
    this.fileName = null;
    this.webcamFileName = null;
    this.startedAtSec = null;
    this.emitStatus();

    return {
      ...result,
      ...(webcamResult ? { webcamFileName: webcamResult.fileName, webcamSizeBytes: webcamResult.sizeBytes } : {}),
    };
  }

  /** Checks for a recording an earlier session never cleanly stopped (crash/refresh). */
  async checkForOrphanedRecording(): Promise<RecoveryPointer | null> {
    return getRecoveryPointer();
  }

  /** Returns the XDF file, and the webcam file too if one was in progress. */
  async recoverOrphaned(pointer: RecoveryPointer): Promise<{ fileName: string; file: File }[]> {
    const results: { fileName: string; file: File }[] = [];
    results.push({ fileName: pointer.fileName, file: await readOpfsRecording(pointer.fileName) });
    if (pointer.webcamFileName) {
      try {
        results.push({ fileName: pointer.webcamFileName, file: await readOpfsRecording(pointer.webcamFileName) });
      } catch {
        // Webcam file may not have actually been created yet if the crash happened right
        // around when it was toggled on — the XDF file is the one that matters most.
      }
    }
    await clearRecoveryPointer();
    return results;
  }

  async discardOrphaned(pointer: RecoveryPointer): Promise<void> {
    await deleteOpfsRecording(pointer.fileName);
    if (pointer.webcamFileName) await deleteOpfsRecording(pointer.webcamFileName);
    await clearRecoveryPointer();
  }

  private async startWebcamCapture(): Promise<void> {
    if (!this.worker || this.mediaRecorder || !this.webcam.mediaStream || !this.fileName) return;

    const webcamFileName = webcamFileNameFor(this.fileName);
    const startPromise = new Promise<void>((resolve) => {
      this.resolveWebcamStart = resolve;
    });
    this.postToWorker({ type: "webcamStart", fileName: webcamFileName });
    await startPromise;

    this.webcamFileName = webcamFileName;
    this.emitStatus();
    await setRecoveryPointer({
      fileName: this.fileName,
      startedAtIso: new Date(this.startedAtSec! * 1000).toISOString(),
      webcamFileName,
    });

    const mimeType = pickWebcamMimeType();
    const recorder = new MediaRecorder(this.webcam.mediaStream, mimeType ? { mimeType } : undefined);
    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data.size === 0) return;
      this.enqueueWebcamChunk(event.data);
    };
    recorder.start(1000); // 1s timeslice — matches the architecture's crash-resilience cadence
    this.mediaRecorder = recorder;

    // Webcam now runs on its own continuous timeline (see pause()'s comment) rather than
    // mirroring the XDF recording's pauses, so a marker noting exactly when it started is
    // the only way to later re-align the two files if needed.
    this.bus.emit("webcam_started", "system", relTimeNow(this.device));
  }

  private enqueueWebcamChunk(blob: Blob): void {
    this.webcamChunkChain = this.webcamChunkChain.then(async () => {
      const data = await blob.arrayBuffer();
      this.postToWorker({ type: "webcamChunk", data }, [data]);
    });
  }

  private async stopWebcamCapture(): Promise<{ fileName: string; sizeBytes: number } | null> {
    if (!this.mediaRecorder) return null;

    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;

    if (recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        recorder.addEventListener("stop", () => resolve(), { once: true });
        recorder.stop();
      });
    }
    // Make sure every chunk that came from this recorder has actually been sent before we
    // tell the worker to finalize the file.
    await this.webcamChunkChain;
    this.bus.emit("webcam_stopped", "system", relTimeNow(this.device));

    if (!this.worker) return null;
    const stopPromise = new Promise<{ fileName: string; sizeBytes: number }>((resolve) => {
      this.resolveWebcamStop = resolve;
    });
    this.postToWorker({ type: "webcamStop" });
    return stopPromise;
  }

  private handleRawSample(event: RawSampleEvent): void {
    if (this.state !== "recording") return;
    const streamId = this.streamIdByKey.get(streamKey(event.group, event.channel));
    if (streamId == null) return;
    this.postToWorker({
      type: "samples",
      streamId,
      timesSec: event.timesSec,
      values: event.values,
      channelCount: 1,
    });
  }

  private handleWorkerMessage(msg: WorkerToMainMessage): void {
    switch (msg.type) {
      case "started":
        this.resolveStart?.();
        this.resolveStart = null;
        break;
      case "stopped":
        this.resolveStop?.({ fileName: msg.fileName, sizeBytes: msg.sizeBytes });
        this.resolveStop = null;
        break;
      case "webcamStarted":
        this.resolveWebcamStart?.();
        this.resolveWebcamStart = null;
        break;
      case "webcamStopped":
        this.resolveWebcamStop?.({ fileName: msg.fileName, sizeBytes: msg.sizeBytes });
        this.resolveWebcamStop = null;
        break;
      case "error":
        this.error = msg.message;
        this.emitStatus();
        break;
    }
  }

  private postToWorker(msg: MainToWorkerMessage, transfer?: Transferable[]): void {
    this.worker?.postMessage(msg, transfer ?? []);
  }
}
