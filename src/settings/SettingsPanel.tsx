import { useEffect, useState } from "react";
import { getFirebaseConfigUrl, setFirebaseConfigUrl } from "../firebase/config";
import { uploadManager, type UploadManagerStatus } from "../firebase/uploadManager";

export function SettingsPanel() {
  const [configUrl, setConfigUrl] = useState(getFirebaseConfigUrl);
  const [savedHint, setSavedHint] = useState(false);
  const [status, setStatus] = useState<UploadManagerStatus>({ pending: [], activeFileName: null, lastError: null });

  useEffect(() => uploadManager.onStatusChange(setStatus), []);

  const save = () => {
    setFirebaseConfigUrl(configUrl.trim());
    setSavedHint(true);
    setTimeout(() => setSavedHint(false), 2000);
  };

  return (
    <section className="panel">
      <h2>Settings</h2>
      <div className="field-grid">
        <label>
          Firebase config URL
          <input type="text" value={configUrl} onChange={(e) => setConfigUrl(e.target.value)} />
        </label>
      </div>
      <div className="button-row" style={{ marginTop: "0.5rem" }}>
        <button onClick={save}>Save</button>
        {savedHint && <span className="hint">Saved — takes effect on next upload.</span>}
      </div>

      <fieldset>
        <legend>Upload queue</legend>
        {status.pending.length === 0 ? (
          <p className="hint">Nothing pending.</p>
        ) : (
          <>
            <ul style={{ margin: "0 0 0.5rem", paddingLeft: "1.1rem" }}>
              {status.pending.map((job) => (
                <li key={job.fileName} className="hint">
                  {job.fileName}
                  {job.fileName === status.activeFileName && " — uploading…"}
                  {job.attempts > 0 && ` (${job.attempts} failed attempt${job.attempts === 1 ? "" : "s"})`}
                </li>
              ))}
            </ul>
            <button onClick={() => void uploadManager.processQueue()}>Retry now</button>
          </>
        )}
        {status.lastError && <p className="error" style={{ marginTop: "0.5rem" }}>{status.lastError}</p>}
      </fieldset>
    </section>
  );
}
