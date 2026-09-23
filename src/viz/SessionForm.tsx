import { useSessionStore } from "../state/sessionStore";

const FIELDS = [
  { key: "experimentName", label: "Experiment name" },
  { key: "subjectName", label: "Subject name" },
  { key: "subjectId", label: "Subject ID" },
  { key: "sessionId", label: "Session ID" },
] as const;

export function SessionForm() {
  const values = useSessionStore((s) => ({
    experimentName: s.experimentName,
    subjectName: s.subjectName,
    subjectId: s.subjectId,
    sessionId: s.sessionId,
  }));
  const setField = useSessionStore((s) => s.setField);

  return (
    <section className="panel">
      <h2>Session</h2>
      <div className="field-grid">
        {FIELDS.map(({ key, label }) => (
          <label key={key}>
            {label}
            <input
              type="text"
              value={values[key]}
              onChange={(e) => setField(key, e.target.value)}
            />
          </label>
        ))}
      </div>
    </section>
  );
}
