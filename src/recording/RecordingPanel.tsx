import { useEffect, useState } from "react";
import { uploadManager } from "../firebase/uploadManager";
import { useSessionStore } from "../state/sessionStore";
import { readOpfsRecording } from "./opfsFiles";
import type { RecordingController, RecordingStatus, StoppedRecording } from "./RecordingController";
import type { RecoveryPointer } from "./recoveryStore";

interface RecordingPanelProps {
  controller: RecordingController;
}

function buildFileName(subjectId: string, sessionId: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const safe = (s: string) => s.trim().replace(/[^a-zA-Z0-9_-]+/g, "_") || "unknown";
  return `${safe(subjectId)}_${safe(sessionId)}_${stamp}.xdf`;
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function formatDuration(sec: number): string {
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function RecordingPanel({ controller }: RecordingPanelProps) {
  const experimentName = useSessionStore((s) => s.experimentName);
  const subjectName = useSessionStore((s) => s.subjectName);
  const subjectId = useSessionStore((s) => s.subjectId);
  const sessionId = useSessionStore((s) => s.sessionId);
  const connectionState = useSessionStore((s) => s.connectionState);
  const deviceName = useSessionStore((s) => s.deviceName);
  const protocol = useSessionStore((s) => s.protocol);
  const presetCode = useSessionStore((s) => s.presetCode);

  const [status, setStatus] = useState<RecordingStatus>(() => controller.getStatus());
  const [orphan, setOrphan] = useState<RecoveryPointer | null>(null);
  const [lastSaved, setLastSaved] = useState<StoppedRecording | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);

  useEffect(() => controller.onStatusChange(setStatus), [controller]);

  useEffect(() => {
    controller.checkForOrphanedRecording().then(setOrphan);
  }, [controller]);

  useEffect(() => {
    if (status.state !== "recording" && status.state !== "paused") return;
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, [status.state]);

  const start = async () => {
    setLastSaved(null);
    await controller.start(buildFileName(subjectId, sessionId));
  };

  const stop = async () => {
    const startedAtSec = status.startedAtSec;
    const result = await controller.stop();
    if (!result) return;
    setLastSaved(result);
    const file = await readOpfsRecording(result.fileName);
    downloadBlob(file, result.fileName);
    if (result.webcamFileName) {
      const webcamFile = await readOpfsRecording(result.webcamFileName);
      downloadBlob(webcamFile, result.webcamFileName);
    }

    // Local download above is the belt; this queues the same two files for Firebase Storage
    // upload (with Firestore metadata written once it lands) as the suspenders — retried in
    // the background, independent of whether the browser tab stays open.
    void uploadManager.enqueue(result.fileName, result.webcamFileName, {
      experimentName,
      subjectName,
      subjectId,
      sessionId,
      deviceName,
      protocol,
      presetCode,
      createdAtIso: new Date((startedAtSec ?? Date.now() / 1000) * 1000).toISOString(),
      xdfSizeBytes: result.sizeBytes,
      webcamSizeBytes: result.webcamSizeBytes,
    });
  };

  const recoverOrphan = async () => {
    if (!orphan) return;
    const files = await controller.recoverOrphaned(orphan);
    for (const { fileName, file } of files) downloadBlob(file, fileName);

    const xdf = files.find((f) => f.fileName === orphan.fileName);
    const webcam = orphan.webcamFileName ? files.find((f) => f.fileName === orphan.webcamFileName) : undefined;
    if (xdf) {
      void uploadManager.enqueue(xdf.fileName, webcam?.fileName, {
        experimentName,
        subjectName,
        subjectId,
        sessionId,
        deviceName,
        protocol,
        presetCode,
        createdAtIso: orphan.startedAtIso,
        xdfSizeBytes: xdf.file.size,
        webcamSizeBytes: webcam?.file.size,
      });
    }
    setOrphan(null);
  };

  const discardOrphan = async () => {
    if (!orphan) return;
    await controller.discardOrphaned(orphan);
    setOrphan(null);
  };

  const elapsed = status.startedAtSec != null ? now - status.startedAtSec : 0;
  const canStart = status.state === "idle" && connectionState === "streaming";

  return (
    <section className="panel">
      <h2>Recording</h2>

      {orphan && (
        <div className="warning">
          <p style={{ margin: 0 }}>
            Found an unfinished recording from a previous session: <code>{orphan.fileName}</code>
            {orphan.webcamFileName && (
              <>
                {" "}
                + <code>{orphan.webcamFileName}</code>
              </>
            )}
          </p>
          <div className="button-row" style={{ marginTop: "0.35rem" }}>
            <button onClick={recoverOrphan}>Download it</button>
            <button onClick={discardOrphan}>Discard</button>
          </div>
        </div>
      )}

      {status.error && <p className="error">{status.error}</p>}

      {status.state === "idle" && (
        <>
          <button className="primary" onClick={start} disabled={!canStart}>
            Start recording
          </button>
          {!canStart && <p className="hint">Connect and start streaming first.</p>}
        </>
      )}

      {(status.state === "starting" || status.state === "stopping") && (
        <p className="hint">{status.state === "starting" ? "Starting…" : "Finalizing…"}</p>
      )}

      {(status.state === "recording" || status.state === "paused") && (
        <div>
          <p>
            {status.state === "paused" ? "Paused" : "Recording"} — {formatDuration(elapsed)}
            {status.webcamFileName && " (+ webcam)"}
          </p>
          <div className="button-row">
            {status.state === "recording" ? (
              <button onClick={() => controller.pause()}>Pause</button>
            ) : (
              <button onClick={() => controller.resume()}>Resume</button>
            )}
            <button onClick={stop}>Stop &amp; download</button>
          </div>
        </div>
      )}

      {lastSaved && status.state === "idle" && (
        <p className="hint">
          Saved {lastSaved.fileName} ({(lastSaved.sizeBytes / 1024).toFixed(1)} KB)
          {lastSaved.webcamFileName &&
            `, ${lastSaved.webcamFileName} (${((lastSaved.webcamSizeBytes ?? 0) / 1024).toFixed(1)} KB)`}
        </p>
      )}
    </section>
  );
}
