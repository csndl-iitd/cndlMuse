import { useEffect, useState } from "react";
import type { MuseDeviceManager } from "../device/MuseDeviceManager";
import { relTimeNow } from "../triggers/relTimeNow";
import type { TriggerBus } from "../triggers/TriggerBus";
import { studyLink, type StudyStatus } from "./studyLink";

export function StudyPanel({ device, bus }: { device: MuseDeviceManager; bus: TriggerBus }) {
  const [status, setStatus] = useState<StudyStatus>(studyLink.status);
  const [configUrl, setConfigUrl] = useState(studyLink.configUrl);

  useEffect(() => studyLink.onStatusChange(setStatus), []);

  const connect = () =>
    void studyLink.connect(configUrl.trim(), (label) => bus.emit(label, "study", relTimeNow(device)));

  return (
    <section className="panel">
      <h2>CNDL Study</h2>
      {status.error && <p className="error">{status.error}</p>}
      {status.state === "connected" ? (
        <>
          <p className="hint">
            Signed in as {status.email}.{" "}
            {status.sessionId ? `Session ${status.sessionId}.` : "Waiting for a session from VS Code."}
          </p>
          <div className="button-row">
            <button onClick={() => void studyLink.disconnect()}>Sign out</button>
          </div>
        </>
      ) : (
        <>
          <div className="field-grid">
            <label>
              Study config URL
              <input type="text" value={configUrl} onChange={(e) => setConfigUrl(e.target.value)} />
            </label>
          </div>
          <div className="button-row" style={{ marginTop: "0.5rem" }}>
            <button onClick={connect} disabled={status.state === "connecting"}>
              {status.state === "connecting" ? "Connecting…" : "Sign in to the study"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
