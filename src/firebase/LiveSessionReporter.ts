import { onDisconnect, onValue, ref, remove, serverTimestamp, set, update, type Database, type Unsubscribe as RtdbUnsubscribe } from "firebase/database";
import type { MuseDeviceManager } from "../device/MuseDeviceManager";
import { buildFileName } from "../recording/fileName";
import { handleStoppedRecording } from "../recording/postStopActions";
import type { RecordingController, RecordingStatus } from "../recording/RecordingController";
import { useSessionStore } from "../state/sessionStore";
import type { TriggerBus } from "../triggers/TriggerBus";
import { relTimeNow } from "../triggers/relTimeNow";
import { ensureSignedIn } from "./auth";
import { getFirebaseApp } from "./config";
import { getFirebaseDatabase } from "./database";
import { deviceKeyFor } from "./deviceKey";

const PRIMARY_EEG_LABELS = ["TP9", "AF7", "AF8", "TP10"] as const;
const DECIMATION_FACTOR = 8; // 256Hz -> 32Hz
const FLUSH_INTERVAL_MS = 250;
// Tolerates ordinary clock skew between the admin's and this device's machines when deciding
// whether a broadcast trigger/command predates this listener — commands/triggers are always
// user-initiated, so a real one landing inside this window right as a tab boots is essentially
// never going to happen in practice, while genuinely stale values (minutes/hours old) still get
// correctly rejected.
const STALE_COMMAND_GRACE_MS = 10_000;

type EegChunk = { t: number[]; v: number[] };

/**
 * Mirrors this tab's session into Realtime Database for the admin panel: a per-device roster
 * entry (metadata, presence, battery), a decimated 4-channel EEG preview, and recording status —
 * and, the other direction, listens for admin-issued commands (remote recording control,
 * broadcast triggers). Keyed by the Muse device's own name rather than this tab's anonymous auth
 * uid, so the roster entry survives reloads/reconnects and multiple simultaneous tabs/devices
 * never collide (see deviceKeyFor). Firebase being unreachable here is never fatal — same
 * philosophy as uploadManager: local recording/charting keep working regardless of whether the
 * admin link is up.
 */
export class LiveSessionReporter {
  private db: Database | null = null;
  private started = false;

  private currentDeviceKey: string | null = null;
  /** Tears down everything set up for the currently-keyed device (presence, meta subscription,
   *  command listener) — called before switching to a new key or on final dispose. */
  private teardownDevice: (() => void) | null = null;

  private sampleCounters = [0, 0, 0, 0];
  private eegChunk: Record<string, EegChunk> = Object.fromEntries(
    PRIMARY_EEG_LABELS.map((label) => [label, { t: [], v: [] }]),
  );
  private flushTimer: ReturnType<typeof setInterval> | null = null;

  private lastTriggerNonce: string | null = null;

  private rawUnsub: (() => void) | null = null;
  private recordingUnsub: (() => void) | null = null;
  private storeUnsub: (() => void) | null = null;
  private triggerRtdbUnsub: RtdbUnsubscribe | null = null;
  private disposed = false;

  constructor(
    private readonly device: MuseDeviceManager,
    private readonly recordingController: RecordingController,
    private readonly bus: TriggerBus,
  ) {}

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    const app = await getFirebaseApp().catch(() => null);
    if (!app) return;
    await ensureSignedIn(app).catch(() => null); // RTDB rules just need *some* authenticated user
    this.db = getFirebaseDatabase(app);

    // The device key isn't known until a Muse actually connects — watch the session store (kept
    // in sync with device.state by ConnectPanel) and (re)wire everything whenever the connected
    // device's name changes, including switching devices within the same tab.
    const recomputeKey = () => {
      const deviceName = useSessionStore.getState().deviceName;
      const key = deviceName ? deviceKeyFor(deviceName) : null;
      if (key === this.currentDeviceKey) return;
      // A graceful in-app disconnect (or a BLE drop that resetConnection() reacts to) never
      // triggers RTDB's onDisconnect — that only fires when the *database* connection itself is
      // lost (tab closed/crashed), not when just the Bluetooth link goes away while the tab (and
      // its RTDB connection) stays open. Without writing this explicitly, the roster would keep
      // showing the device's last-known "live" state forever after an ordinary disconnect.
      if (this.currentDeviceKey && this.db) {
        void update(ref(this.db, `devices/${this.currentDeviceKey}`), {
          presence: false,
          connectionState: "disconnected",
        });
      }
      this.teardownDevice?.();
      this.teardownDevice = null;
      this.currentDeviceKey = key;
      this.sampleCounters = [0, 0, 0, 0];
      for (const label of PRIMARY_EEG_LABELS) this.eegChunk[label] = { t: [], v: [] };
      if (key) this.teardownDevice = this.setupForDevice(key);
    };
    recomputeKey();
    this.storeUnsub = useSessionStore.subscribe(recomputeKey);

    this.rawUnsub = this.device.onRawSample((event) => {
      if (event.group !== "eeg" || event.channel >= PRIMARY_EEG_LABELS.length) return;
      const label = PRIMARY_EEG_LABELS[event.channel];
      const bucket = this.eegChunk[label];
      for (let i = 0; i < event.timesSec.length; i++) {
        if (this.sampleCounters[event.channel]++ % DECIMATION_FACTOR === 0) {
          bucket.t.push(event.timesSec[i]);
          bucket.v.push(event.values[i]);
        }
      }
    });
    this.flushTimer = setInterval(() => this.flushEeg(), FLUSH_INTERVAL_MS);

    this.recordingUnsub = this.recordingController.onStatusChange((status) => this.writeRecordingStatus(status));

    this.setupTriggerBroadcastListener();
  }

  /** Sets up everything keyed to one specific device: presence/meta, the recording-command
   *  listener, and an initial recording-status write. Returns a teardown function. */
  private setupForDevice(deviceKey: string): () => void {
    if (!this.db) return () => {};
    const db = this.db;

    const deviceRef = ref(db, `devices/${deviceKey}`);
    const connectedRef = ref(db, ".info/connected");
    const presenceListener = onValue(connectedRef, (snap) => {
      if (snap.val() !== true) return;
      // Applied server-side the instant this connection drops (tab closed, crash, network
      // loss) — battery/experiment fields are deliberately left untouched so the roster keeps
      // showing "last known" values for a device that's currently offline.
      onDisconnect(deviceRef).update({ presence: false, connectionState: "disconnected" });
      void update(deviceRef, { presence: true });
    });

    const writeMeta = () => {
      const s = useSessionStore.getState();
      void update(deviceRef, {
        deviceName: s.deviceName,
        protocol: s.protocol,
        presetCode: s.presetCode,
        experimentName: s.experimentName,
        subjectName: s.subjectName,
        subjectId: s.subjectId,
        sessionId: s.sessionId,
        connectionState: s.connectionState,
        batteryLevel: s.batteryLevel,
        updatedAt: serverTimestamp(),
      });
    };
    writeMeta();
    const metaUnsub = useSessionStore.subscribe(writeMeta);

    this.writeRecordingStatus(this.recordingController.getStatus());

    // Same staleness guard as the trigger broadcast listener — a command is a single overwritten
    // value, so attaching this listener always sees whatever the last command for this device
    // ever was, even from a previous connection hours ago. Ignore anything older than "now".
    const attachedAtMs = Date.now();
    let lastRecordingCommandNonce: string | null = null;
    const cmdRef = ref(db, `liveSessions/${deviceKey}/commands/recording`);
    const commandUnsub = onValue(cmdRef, (snap) => {
      const cmd = snap.val() as { action?: string; nonce?: string; issuedAt?: number } | null;
      if (!cmd?.action || !cmd.nonce || cmd.nonce === lastRecordingCommandNonce) return;
      if (cmd.issuedAt == null || cmd.issuedAt < attachedAtMs - STALE_COMMAND_GRACE_MS) return;
      lastRecordingCommandNonce = cmd.nonce;
      this.handleRecordingCommand(cmd.action);
    });

    return () => {
      presenceListener();
      metaUnsub();
      commandUnsub();
    };
  }

  private handleRecordingCommand(action: string): void {
    switch (action) {
      case "start": {
        const s = useSessionStore.getState();
        void this.recordingController.start(buildFileName(s.subjectId, s.sessionId));
        break;
      }
      case "pause":
        this.recordingController.pause();
        break;
      case "resume":
        this.recordingController.resume();
        break;
      case "stop": {
        // Captured before stop() resets it — StoppedRecording itself doesn't carry it.
        const startedAtSec = this.recordingController.getStatus().startedAtSec;
        void this.recordingController.stop().then(async (result) => {
          if (!result) return;
          const s = useSessionStore.getState();
          await handleStoppedRecording(result, {
            experimentName: s.experimentName,
            subjectName: s.subjectName,
            subjectId: s.subjectId,
            sessionId: s.sessionId,
            deviceName: s.deviceName,
            protocol: s.protocol,
            presetCode: s.presetCode,
            createdAtIso: new Date((startedAtSec ?? Date.now() / 1000) * 1000).toISOString(),
          });
        });
        break;
      }
    }
  }

  private flushEeg(): void {
    if (!this.db || !this.currentDeviceKey) return;
    const hasData = PRIMARY_EEG_LABELS.some((label) => this.eegChunk[label].t.length > 0);
    if (!hasData) return;

    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    for (const label of PRIMARY_EEG_LABELS) {
      payload[label] = this.eegChunk[label];
      this.eegChunk[label] = { t: [], v: [] };
    }
    void update(ref(this.db, `liveSessions/${this.currentDeviceKey}/eeg`), payload);
  }

  private writeRecordingStatus(status: RecordingStatus): void {
    if (!this.db || !this.currentDeviceKey) return;
    void set(ref(this.db, `liveSessions/${this.currentDeviceKey}/recording`), {
      state: status.state,
      fileName: status.fileName,
      startedAtSec: status.startedAtSec,
      error: status.error,
    });
    // Denormalized onto the device's own roster entry too, so every tile can show recording
    // state without the roster having to separately subscribe to every device's liveSessions
    // subtree (which also carries the much chattier EEG preview data).
    void update(ref(this.db, `devices/${this.currentDeviceKey}`), { recordingState: status.state });
  }

  private setupTriggerBroadcastListener(): void {
    if (!this.db) return;
    // `broadcast/trigger` is a single overwritten value, not a queue — a listener that just
    // attached always receives whatever the *last* broadcast was, even if it's from an
    // unrelated session hours ago. Ignoring anything issued before this listener existed stops
    // that stale value from replaying itself into a freshly-loaded tab's trigger log.
    const attachedAtMs = Date.now();
    const triggerRef = ref(this.db, "broadcast/trigger");
    this.triggerRtdbUnsub = onValue(triggerRef, (snap) => {
      const trigger = snap.val() as { label?: string; nonce?: string; issuedAt?: number } | null;
      if (!trigger?.label || !trigger.nonce || trigger.nonce === this.lastTriggerNonce) return;
      if (trigger.issuedAt == null || trigger.issuedAt < attachedAtMs - STALE_COMMAND_GRACE_MS) return;
      this.lastTriggerNonce = trigger.nonce;
      this.bus.emit(trigger.label, "admin", relTimeNow(this.device));
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rawUnsub?.();
    this.recordingUnsub?.();
    this.storeUnsub?.();
    this.triggerRtdbUnsub?.();
    this.teardownDevice?.();
    this.teardownDevice = null;
    if (this.flushTimer) clearInterval(this.flushTimer);
  }

  /** Called when this tab turns out to be an admin session, not a participant one: every tab
   *  starts out reporting as a participant (there's no way to know in advance it's about to
   *  become an admin session). If a device had already connected in this tab before login, this
   *  tears the reporter down and removes its roster/live entries; if not, dispose() alone is a
   *  no-op beyond stopping listeners. */
  async disposeForAdminTakeover(): Promise<void> {
    const { db, currentDeviceKey } = this;
    this.dispose();
    if (!db || !currentDeviceKey) return;
    await Promise.all([
      remove(ref(db, `devices/${currentDeviceKey}`)).catch(() => {}),
      remove(ref(db, `liveSessions/${currentDeviceKey}`)).catch(() => {}),
    ]);
  }
}
