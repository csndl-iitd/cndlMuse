import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import "./App.css";
import { AdminDashboard } from "./admin/AdminDashboard";
import { AdminLoginPanel } from "./admin/AdminLoginPanel";
import { adminAuth, isAdminUser } from "./admin/adminAuth";
import { MuseDeviceManager } from "./device/MuseDeviceManager";
import { getRecoveryPointer } from "./recording/recoveryStore";
import { RecordingController } from "./recording/RecordingController";
import { RecordingPanel } from "./recording/RecordingPanel";
import { SettingsPanel } from "./settings/SettingsPanel";
import { SetupInstructionsModal } from "./setup/SetupInstructionsModal";
import { StudyPanel } from "./study/StudyPanel";
import { FloatingTriggerInput } from "./triggers/FloatingTriggerInput";
import { TriggerBus } from "./triggers/TriggerBus";
import { TriggerPanel } from "./triggers/TriggerPanel";
import { ChartGroup } from "./viz/ChartGroup";
import { ConnectPanel } from "./viz/ConnectPanel";
import { ControlsPanel } from "./viz/ControlsPanel";
import { SessionForm } from "./viz/SessionForm";
import { WebcamController } from "./webcam/WebcamController";
import { WebcamPreview } from "./webcam/WebcamPreview";
import { LiveSessionReporter } from "./firebase/LiveSessionReporter";
import { uploadManager } from "./firebase/uploadManager";

export default function App() {
  const [device] = useState(() => new MuseDeviceManager());
  const [triggerBus] = useState(() => new TriggerBus());
  const [webcam] = useState(() => new WebcamController());
  const [recordingController] = useState(() => new RecordingController(device, triggerBus, webcam));
  const [liveSessionReporter] = useState(
    () => new LiveSessionReporter(device, recordingController, triggerBus),
  );
  // Only affects layout below the mobile breakpoint (see App.css) — on wider screens the
  // sidebar is always visible regardless of this state.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [adminUser, setAdminUser] = useState<User | null>(null);
  const bootStarted = useRef(false);

  useEffect(() => {
    // React StrictMode double-invokes this effect in dev; without this guard the second
    // invocation's `uploadManager.start()` call (a near-instant no-op thanks to its own internal
    // guard) can race ahead and call `liveSessionReporter.start()` before the first invocation's
    // slower auth sign-in has actually finished — two concurrent anonymous sign-ins fighting
    // over who's "current" leaves the loser writing under a uid the security rules now reject.
    if (bootStarted.current) return;
    bootStarted.current = true;

    // A recovery pointer here means the previous session never called stop() cleanly (crash or
    // refresh mid-recording) — the same signal RecordingPanel uses for its orphan-recovery UI.
    // uploadManager reuses it to decide whether to keep the existing anonymous identity (so an
    // eventual upload of that orphaned recording stays attributed to its original owner) instead
    // of rotating to a fresh one.
    void getRecoveryPointer().then(async (pointer) => {
      await uploadManager.start(pointer != null);
      // Started only after uploadManager's boot auth has fully settled, so it never races the
      // delete-stale-anon-user-then-recreate logic in ensureAuthForBoot.
      void liveSessionReporter.start();
    });
  }, [liveSessionReporter]);

  useEffect(() => adminAuth.onChange(setAdminUser), []);

  useEffect(() => {
    // Every tab starts out reporting as a participant (there's no way to know in advance it's
    // about to become an admin session) — once it actually turns out to be one, tear that
    // reporting down and clean up the phantom liveMeta/liveSessions entry it left behind.
    if (isAdminUser(adminUser)) void liveSessionReporter.disposeForAdminTakeover();
  }, [adminUser, liveSessionReporter]);

  if (isAdminUser(adminUser)) {
    return <AdminDashboard />;
  }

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
          <StudyPanel device={device} bus={triggerBus} />
          <SettingsPanel />
          <AdminLoginPanel />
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
