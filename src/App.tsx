import { useEffect, useState } from "react";
import "./App.css";
import { MuseDeviceManager } from "./device/MuseDeviceManager";
import { getRecoveryPointer } from "./recording/recoveryStore";
import { RecordingController } from "./recording/RecordingController";
import { RecordingPanel } from "./recording/RecordingPanel";
import { SettingsPanel } from "./settings/SettingsPanel";
import { SetupInstructionsModal } from "./setup/SetupInstructionsModal";
import { FloatingTriggerInput } from "./triggers/FloatingTriggerInput";
import { TriggerBus } from "./triggers/TriggerBus";
import { TriggerPanel } from "./triggers/TriggerPanel";
import { ChartGroup } from "./viz/ChartGroup";
import { ConnectPanel } from "./viz/ConnectPanel";
import { ControlsPanel } from "./viz/ControlsPanel";
import { SessionForm } from "./viz/SessionForm";
import { WebcamController } from "./webcam/WebcamController";
import { WebcamPreview } from "./webcam/WebcamPreview";
import { uploadManager } from "./firebase/uploadManager";

export default function App() {
  const [device] = useState(() => new MuseDeviceManager());
  const [triggerBus] = useState(() => new TriggerBus());
  const [webcam] = useState(() => new WebcamController());
  const [recordingController] = useState(() => new RecordingController(device, triggerBus, webcam));
  // Only affects layout below the mobile breakpoint (see App.css) — on wider screens the
  // sidebar is always visible regardless of this state.
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    // A recovery pointer here means the previous session never called stop() cleanly (crash or
    // refresh mid-recording) — the same signal RecordingPanel uses for its orphan-recovery UI.
    // uploadManager reuses it to decide whether to keep the existing anonymous identity (so an
    // eventual upload of that orphaned recording stays attributed to its original owner) instead
    // of rotating to a fresh one.
    void getRecoveryPointer().then((pointer) => uploadManager.start(pointer != null));
  }, []);

  return (
    <div className="app">
      <header>
        <button
          className="sidebar-toggle"
          onClick={() => setSidebarOpen((v) => !v)}
          aria-label={sidebarOpen ? "Close settings" : "Open settings"}
          aria-expanded={sidebarOpen}
        >
          ☰
        </button>
        <h1>CndlMuse</h1>
      </header>
      <div className="layout">
        {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
        <aside className={`sidebar${sidebarOpen ? " open" : ""}`}>
          <SessionForm />
          <ConnectPanel device={device} />
          <RecordingPanel controller={recordingController} />
          <WebcamPreview webcam={webcam} />
          <ControlsPanel device={device} />
          <TriggerPanel device={device} bus={triggerBus} />
          <SettingsPanel />
        </aside>
        <main>
          <ChartGroup device={device} />
        </main>
      </div>
      <FloatingTriggerInput device={device} bus={triggerBus} />
      <SetupInstructionsModal />
    </div>
  );
}
