import { ref, set } from "firebase/database";
import { useState } from "react";
import { getFirebaseApp } from "../firebase/config";
import { getFirebaseDatabase } from "../firebase/database";

/** Sends one trigger to every currently-listening session at once (broadcast/trigger, see
 *  LiveSessionReporter's setupTriggerBroadcastListener) — same idiom as the participant-side
 *  FloatingTriggerInput, just addressed to everyone instead of this one device. */
export function BroadcastTriggerBar() {
  const [label, setLabel] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    setSending(true);
    setError(null);
    try {
      const app = await getFirebaseApp();
      const db = getFirebaseDatabase(app);
      await set(ref(db, "broadcast/trigger"), {
        label: trimmed,
        nonce: crypto.randomUUID(),
        issuedAt: Date.now(),
      });
      setLabel("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="button-row" style={{ marginBottom: "var(--space-3)" }}>
      <input
        type="text"
        placeholder="Trigger message for all active sessions"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void send()}
        style={{ flex: 1, minWidth: 0, maxWidth: "24rem" }}
      />
      <button className="primary" onClick={() => void send()} disabled={sending || !label.trim()}>
        Broadcast
      </button>
      {error && <span className="error">{error}</span>}
    </div>
  );
}
