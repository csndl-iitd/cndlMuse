export interface StreamPlan {
  streamId: number;
  name: string;
  type: string;
  channelCount: number;
  nominalSrateHz: number;
  channelFormat: "float32" | "string";
  channelLabels?: string[];
  unit?: string;
}

export interface RecordingStartInfo {
  sessionFileName: string;
  /** Same instant as startEpochSec, as an ISO string — this is what "0" in every timestamp
   * written to the file means in absolute wall-clock terms. */
  createdAtIso: string;
  /** Epoch seconds for the recording's own t=0. All samples/markers/clock-offsets arrive here
   * as absolute epoch seconds (same clock as everywhere else in the app) and get converted to
   * recording-relative seconds by subtracting this, once, in the worker. */
  startEpochSec: number;
  streams: StreamPlan[];
}

export type MainToWorkerMessage =
  | { type: "start"; info: RecordingStartInfo }
  /** timesSec are absolute epoch seconds — the worker subtracts startEpochSec before writing. */
  | { type: "samples"; streamId: number; timesSec: Float64Array; values: Float32Array; channelCount: number }
  /** atSec is absolute epoch seconds — same conversion as above. */
  | { type: "marker"; streamId: number; atSec: number; label: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "stop" }
  /** Opens a second, independent OPFS file for raw MediaRecorder webm chunks — unrelated to
   * the XDF stream plumbing above, just piggybacking on the same worker/flush/crash-recovery
   * machinery since it already exists. Can start any time after "start" (webcam may be
   * enabled mid-recording), and stops independently of the XDF recording via "webcamStop". */
  | { type: "webcamStart"; fileName: string }
  | { type: "webcamChunk"; data: ArrayBuffer }
  | { type: "webcamStop" };

export type WorkerToMainMessage =
  | { type: "started" }
  | { type: "error"; message: string }
  | { type: "stopped"; fileName: string; sizeBytes: number }
  | { type: "webcamStarted" }
  | { type: "webcamStopped"; fileName: string; sizeBytes: number };
