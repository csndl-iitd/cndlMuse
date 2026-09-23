import { useEffect, useRef, useState } from "react";
import type { WebcamController } from "./WebcamController";

interface WebcamPreviewProps {
  webcam: WebcamController;
}

export function WebcamPreview({ webcam }: WebcamPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [enabled, setEnabled] = useState(webcam.isEnabled);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => webcam.onEnabledChange(setEnabled), [webcam]);
  useEffect(() => webcam.onError(setError), [webcam]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = webcam.mediaStream;
  }, [enabled, webcam]);

  const toggle = async () => {
    setError(null);
    if (enabled) {
      webcam.disable();
      return;
    }
    setBusy(true);
    try {
      await webcam.enable();
    } catch {
      // error already surfaced via onError
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2>Webcam</h2>
      {error && <p className="error">{error}</p>}
      <label className="toggle">
        <input type="checkbox" checked={enabled} disabled={busy} onChange={toggle} />
        Enable preview
      </label>
      {enabled && <video ref={videoRef} autoPlay muted playsInline className="webcam-preview" />}
    </section>
  );
}
