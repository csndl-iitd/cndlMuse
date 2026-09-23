import { useState } from "react";

const DISMISSED_KEY = "cndlmuse.setupInstructionsDismissed";

const WEBSOCAT_SETUP = `wget https://github.com/vi/websocat/releases/latest/download/websocat.x86_64-unknown-linux-musl -O websocat

chmod a+x websocat

./websocat -t ws-l:127.0.0.1:8080 broadcast:mirror:`;

const CHROME_LAUNCH = `google-chrome --enable-experimental-web-platform-features`;

export function SetupInstructionsModal() {
  const [open, setOpen] = useState(() => localStorage.getItem(DISMISSED_KEY) !== "1");
  const [dontShowAgain, setDontShowAgain] = useState(false);

  if (!open) return null;

  const close = () => {
    if (dontShowAgain) localStorage.setItem(DISMISSED_KEY, "1");
    setOpen(false);
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="setup-modal-title">
      <div className="modal">
        <h2 id="setup-modal-title">Ubuntu / Chrome setup</h2>
        <p className="hint">
          Two things a Linux + Chrome trigger setup needs that aren&apos;t obvious up front — skip
          this if you&apos;ve already got them running.
        </p>

        <p>
          <strong>Terminal 1</strong> — a local broadcast relay so multiple clients (this app and
          whatever sends triggers) can share one websocket:
        </p>
        <pre>
          <code>{WEBSOCAT_SETUP}</code>
        </pre>

        <p>
          <strong>Terminal 2</strong> — launch Chrome with the flag Web Bluetooth needs on some
          Ubuntu setups:
        </p>
        <pre>
          <code>{CHROME_LAUNCH}</code>
        </pre>

        <div className="button-row" style={{ marginTop: "var(--space-3)" }}>
          <label className="toggle">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
            />
            Don&apos;t show this again
          </label>
          <button className="primary" onClick={close}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
