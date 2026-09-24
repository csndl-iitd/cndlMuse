import { onValue, ref, set, type Database } from "firebase/database";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RecordingState } from "../recording/RecordingController";
import { TimeSeriesChart, type TimeSeriesChartHandle } from "../viz/TimeSeriesChart";
import { PRIMARY_EEG_LABELS, RemoteSessionMirror } from "./RemoteSessionMirror";
import { isDeviceLive, isDeviceLowBattery, LOW_BATTERY_THRESHOLD, type DeviceEntry } from "./SessionsRoster";

const CHANNEL_COLORS: Record<(typeof PRIMARY_EEG_LABELS)[number], string> = {
  TP9: "#6b7280",
  AF7: "#f59e0b",
  AF8: "#3b82f6",
  TP10: "#10b981",
};

// Hoisted to a stable reference: TimeSeriesChart tears down and rebuilds its whole uPlot
// instance whenever fixedYRange changes identity, so passing a fresh `{min,max}` object literal
// as a prop on every render (this component re-renders whenever the roster's `device` data
// changes, which happens often) made the chart blank-then-repopulate on a visible cycle.
const EEG_Y_RANGE = { min: -4, max: 4 };



interface RemoteRecordingStatus {
  state: RecordingState;
  fileName: string | null;
  startedAtSec: number | null;
  error: string | null;
}

interface ParticipantTabProps {
  db: Database;
  deviceKey: string;
  device: DeviceEntry;
}

function sendRecordingCommand(db: Database, deviceKey: string, action: "start" | "pause" | "resume" | "stop"): void {
  void set(ref(db, `liveSessions/${deviceKey}/commands/recording`), {
    action,
    nonce: crypto.randomUUID(),
    issuedAt: Date.now(),
  });
}

export function ParticipantTab({ db, deviceKey, device }: ParticipantTabProps) {
  const [recording, setRecording] = useState<RemoteRecordingStatus | null>(null);
  const [mirror, setMirror] = useState<RemoteSessionMirror | null>(null);
  const chartRef = useRef<TimeSeriesChartHandle>(null);
  // Fixed once per mounted tab — only used to offset the chart's elapsed-time axis labels.
  const streamStartSecRef = useRef(Date.now() / 1000);

  useEffect(() => {
    const m = new RemoteSessionMirror(db, deviceKey);
    m.start();
    setMirror(m);
    return () => {
      m.dispose();
      setMirror(null);
    };
  }, [db, deviceKey]);

  useEffect(() => {
    return onValue(ref(db, `liveSessions/${deviceKey}/recording`), (snap) => {
      setRecording((snap.val() as RemoteRecordingStatus | null) ?? null);
    });
  }, [db, deviceKey]);

  useEffect(() => {
    const id = setInterval(() => {
      chartRef.current?.update(Date.now() / 1000, 20, EEG_Y_RANGE);
    }, 500);
    return () => clearInterval(id);
  }, [deviceKey]);

  // Only recomputed when the mirror instance itself changes (once per mount) — the underlying
  // RingBuffers are mutated in place by RemoteSessionMirror, so a stable series array here lets
  // TimeSeriesChart keep its one uPlot instance instead of tearing it down every re-render.
  const series = useMemo(
    () =>
      mirror
        ? PRIMARY_EEG_LABELS.map((label) => ({ label, color: CHANNEL_COLORS[label], buffer: mirror.buffers[label] }))
        : [],
    [mirror],
  );

  const live = isDeviceLive(device);
  const lowBattery = isDeviceLowBattery(device);
  const canStart = !recording || recording.state === "idle";
  const isRecording = recording?.state === "recording";
  const isPaused = recording?.state === "paused";

  return (
    <section className="panel">
      <h2>
        {device.deviceName || deviceKey}
        {!live && <span className="participant-offline-badge">offline</span>}
        {lowBattery && <span className="participant-offline-badge">low battery</span>}
      </h2>
      <p className="hint">
        {device.experimentName || "—"} · {device.subjectId || "—"} ({device.subjectName || "—"}) · session{" "}
        {device.sessionId || "—"}
      </p>
      <p className="hint">
        {device.protocol || "—"} · preset {device.presetCode || "—"} · battery{" "}
        {device.batteryLevel != null ? `${Math.round(device.batteryLevel)}%` : "—"}
        {lowBattery && ` (below ${LOW_BATTERY_THRESHOLD}%)`} · {device.connectionState || "unknown"}
      </p>

      {!live && (
        <p className="warning">
          This device isn't currently connected/streaming — showing its last known status. Live EEG and
          recording controls resume once it reconnects.
        </p>
      )}

      {series.length > 0 && (
        <TimeSeriesChart
          ref={chartRef}
          title="EEG (live, 32Hz, z-scored)"
          series={series}
          zScore
          fixedYRange={EEG_Y_RANGE}
          syncKey={`admin-${deviceKey}`}
          streamStartSec={streamStartSecRef.current}
        />
      )}

      <fieldset>
        <legend>Recording {recording?.error && <span className="error">{recording.error}</span>}</legend>
        <p className="hint">
          {recording?.state ?? "unknown"}
          {recording?.fileName && ` — ${recording.fileName}`}
        </p>
        <div className="button-row">
          <button disabled={!live || !canStart} onClick={() => sendRecordingCommand(db, deviceKey, "start")}>
            Start
          </button>
          <button disabled={!live || !isRecording} onClick={() => sendRecordingCommand(db, deviceKey, "pause")}>
            Pause
          </button>
          <button disabled={!live || !isPaused} onClick={() => sendRecordingCommand(db, deviceKey, "resume")}>
            Resume
          </button>
          <button
            disabled={!live || (!isRecording && !isPaused)}
            onClick={() => sendRecordingCommand(db, deviceKey, "stop")}
          >
            Stop
          </button>
        </div>
      </fieldset>
    </section>
  );
}
