import { useEffect, useMemo, useState } from "react";
import type { FirebaseApp } from "firebase/app";
import { exportSessionsAsBids } from "./bids/bidsExport";
import { getFirebaseApp } from "../firebase/config";
import { deleteRecordingFile } from "../firebase/storage";
import { listAllSessionDocs, markFilesDeleted, updateSessionMetadata, type SessionDoc } from "../firebase/firestore";
import { downloadBlob } from "../recording/postStopActions";

function formatBytes(n: number | null): string {
  if (n == null) return "—";
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

interface SessionRowProps {
  doc: SessionDoc;
  app: FirebaseApp;
  selected: boolean;
  onToggle: () => void;
  onSaved: () => void;
}

function SessionRow({ doc, app, selected, onToggle, onSaved }: SessionRowProps) {
  const [editing, setEditing] = useState(false);
  const [experimentName, setExperimentName] = useState(doc.experimentName);
  const [subjectName, setSubjectName] = useState(doc.subjectName);
  const [subjectId, setSubjectId] = useState(doc.subjectId);
  const [sessionId, setSessionId] = useState(doc.sessionId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startEdit = () => {
    setExperimentName(doc.experimentName);
    setSubjectName(doc.subjectName);
    setSubjectId(doc.subjectId);
    setSessionId(doc.sessionId);
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateSessionMetadata(app, doc.id, { experimentName, subjectName, subjectId, sessionId });
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <tr style={{ borderTop: "1px solid var(--border)" }}>
        <td>
          <input type="checkbox" checked={selected} onChange={onToggle} />
        </td>
        <td colSpan={2}>
          <div style={{ display: "flex", gap: "0.3rem", flexWrap: "wrap" }}>
            <input
              type="text"
              placeholder="Experiment"
              value={experimentName}
              onChange={(e) => setExperimentName(e.target.value)}
              style={{ width: "7rem" }}
            />
            <input
              type="text"
              placeholder="Subject name"
              value={subjectName}
              onChange={(e) => setSubjectName(e.target.value)}
              style={{ width: "6rem" }}
            />
            <input
              type="text"
              placeholder="Subject ID"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              style={{ width: "5rem" }}
            />
            <input
              type="text"
              placeholder="Session ID"
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              style={{ width: "5rem" }}
            />
          </div>
          {error && <p className="error">{error}</p>}
        </td>
        <td>{doc.recordedAt ? new Date(doc.recordedAt).toLocaleString() : "—"}</td>
        <td>{formatBytes(doc.xdfSizeBytes)}</td>
        <td>{doc.webcamPath ? formatBytes(doc.webcamSizeBytes) : "—"}</td>
        <td>
          <div className="button-row">
            <button className="primary" onClick={() => void save()} disabled={saving}>
              Save
            </button>
            <button onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr style={{ borderTop: "1px solid var(--border)" }}>
      <td>
        <input type="checkbox" checked={selected} onChange={onToggle} />
      </td>
      <td>
        {doc.subjectId || "—"} ({doc.subjectName || "—"})
      </td>
      <td>{doc.sessionId || "—"}</td>
      <td>{doc.recordedAt ? new Date(doc.recordedAt).toLocaleString() : "—"}</td>
      <td>{formatBytes(doc.xdfSizeBytes)}</td>
      <td>{doc.webcamPath ? formatBytes(doc.webcamSizeBytes) : "—"}</td>
      <td>
        {doc.filesDeletedAt ? "files deleted" : "available"}
        <button style={{ marginLeft: "var(--space-2)" }} onClick={startEdit}>
          Edit
        </button>
      </td>
    </tr>
  );
}

export function ExportDashboard() {
  const [app, setApp] = useState<FirebaseApp | null>(null);
  const [sessions, setSessions] = useState<SessionDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async (firebaseApp: FirebaseApp) => {
    setLoading(true);
    setError(null);
    try {
      const docs = await listAllSessionDocs(firebaseApp);
      docs.sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1));
      setSessions(docs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void getFirebaseApp().then((a) => {
      setApp(a);
      void refresh(a);
    });
  }, []);

  const byExperiment = useMemo(() => {
    const groups = new Map<string, SessionDoc[]>();
    for (const s of sessions) {
      const key = s.experimentName || "(no experiment name)";
      const list = groups.get(key) ?? [];
      list.push(s);
      groups.set(key, list);
    }
    // Experiments where every session's files are already deleted sink to the bottom — nothing
    // left to export/manage there, so they'd otherwise just clutter the top of a long list.
    const entries = [...groups.entries()];
    const isFullyDeleted = (docs: SessionDoc[]) => docs.every((d) => d.filesDeletedAt);
    const active = entries.filter(([, docs]) => !isFullyDeleted(docs));
    const deleted = entries.filter(([, docs]) => isFullyDeleted(docs));
    return [...active, ...deleted];
  }, [sessions]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllInExperiment = (docs: SessionDoc[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const allSelected = docs.every((d) => next.has(d.id));
      for (const d of docs) {
        if (allSelected) next.delete(d.id);
        else next.add(d.id);
      }
      return next;
    });
  };

  const selectedDocs = sessions.filter((s) => selected.has(s.id));

  const download = async () => {
    if (!app || selectedDocs.length === 0) return;
    setBusy("Preparing BIDS export…");
    setError(null);
    try {
      const blob = await exportSessionsAsBids(app, selectedDocs, (p) =>
        setBusy(`Exporting ${p.current}/${p.total}: ${p.fileName}`),
      );
      downloadBlob(blob, `cndlmuse-bids-export-${Date.now()}.zip`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const deleteFiles = async () => {
    if (!app || selectedDocs.length === 0) return;
    const eligible = selectedDocs.filter((s) => !s.filesDeletedAt);
    if (eligible.length === 0) return;
    if (
      !window.confirm(
        `Permanently delete the recording files for ${eligible.length} session(s)? The metadata record stays, but the XDF/webcam data cannot be recovered.`,
      )
    ) {
      return;
    }
    setBusy(`Deleting files for ${eligible.length} session(s)…`);
    setError(null);
    try {
      for (const s of eligible) {
        await deleteRecordingFile(app, s.xdfPath);
        if (s.webcamPath) await deleteRecordingFile(app, s.webcamPath);
        await markFilesDeleted(app, s.id);
      }
      await refresh(app);
      setSelected(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <p className="hint">Loading sessions…</p>;

  return (
    <div>
      <div className="button-row" style={{ marginBottom: "var(--space-3)" }}>
        <button className="primary" onClick={() => void download()} disabled={!!busy || selectedDocs.length === 0}>
          Download BIDS zip ({selectedDocs.length})
        </button>
        <button onClick={() => void deleteFiles()} disabled={!!busy || selectedDocs.length === 0}>
          Delete files ({selectedDocs.length})
        </button>
        {busy && <span className="hint">{busy}</span>}
        {error && <span className="error">{error}</span>}
      </div>

      {sessions.length === 0 && <p className="hint">No recordings uploaded yet.</p>}

      {app &&
        byExperiment.map(([experimentName, docs]) => (
          <section className="panel" key={experimentName} style={{ marginBottom: "var(--space-3)" }}>
            <h2>
              {experimentName}{" "}
              <button style={{ marginLeft: "var(--space-2)" }} onClick={() => toggleAllInExperiment(docs)}>
                Select all
              </button>
            </h2>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--text-muted)" }}>
                  <th></th>
                  <th>Subject</th>
                  <th>Session</th>
                  <th>Recorded</th>
                  <th>XDF size</th>
                  <th>Webcam size</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <SessionRow
                    key={d.id}
                    doc={d}
                    app={app}
                    selected={selected.has(d.id)}
                    onToggle={() => toggle(d.id)}
                    onSaved={() => void refresh(app)}
                  />
                ))}
              </tbody>
            </table>
          </section>
        ))}
    </div>
  );
}
