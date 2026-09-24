import { useState } from "react";
import { adminAuth } from "./adminAuth";

export function AdminLoginPanel() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      await adminAuth.signIn(email.trim(), password);
      // A successful sign-in flips App.tsx into the admin dashboard via adminAuth.onChange —
      // nothing else to do here.
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="panel">
      <h2>Admin</h2>
      <form onSubmit={submit} className="field-grid">
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={pending || !email.trim() || !password}>
          {pending ? "Logging in…" : "Log in"}
        </button>
      </form>
    </section>
  );
}
