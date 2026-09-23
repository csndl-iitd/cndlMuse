import { MuseAthenaClient, MuseClient, selectOpticsChannels } from "muse-jsx";
import type { AthenaPreset, XYZ } from "muse-jsx";
import type { Subscription } from "rxjs";
import { RingBuffer } from "../buffers/RingBuffer";
import { BandpassFilter } from "../dsp/BandpassFilter";
import {
  ATHENA_EEG_CHANNEL_LABELS,
  ATHENA_MAX_OPTICAL_CHANNELS,
  CLASSIC_EEG_CHANNEL_LABELS,
  CLASSIC_PPG_CHANNEL_LABELS,
  detectProtocolFromName,
  NOMINAL_RATE_HZ,
  type ChannelGroup,
  type MuseConnectionState,
  type MuseProtocol,
} from "./types";

const MUSE_SERVICE = 0xfe8d;
const WINDOW_SEC_CAPACITY = 65; // slightly more than the largest selectable time window (60s)
const EEG_CAPACITY = Math.ceil(NOMINAL_RATE_HZ.eeg * WINDOW_SEC_CAPACITY);
const MOTION_CAPACITY = Math.ceil(NOMINAL_RATE_HZ.acc * WINDOW_SEC_CAPACITY);
const PPG_CAPACITY = Math.ceil(NOMINAL_RATE_HZ.ppg * WINDOW_SEC_CAPACITY);
const MAX_EEG_CHANNELS = 8; // Athena's ceiling; classic only ever fills 0-4

type Unsubscribe = () => void;
type MotionAxisSample = Pick<XYZ, "x" | "y" | "z">;

/** A raw, unfiltered batch of samples exactly as pushed into a ring buffer — the recording
 * engine subscribes to this rather than reading the (bounded, display-only) ring buffers
 * back out, since those can legitimately drop old data and were never meant to be a
 * source of truth for anything that needs the complete, gapless stream. */
export interface RawSampleEvent {
  group: ChannelGroup;
  channel: number;
  timesSec: Float64Array;
  values: Float32Array;
}

/** Interpolates per-sample timestamps within a batch, treating `endMs` as the last sample's time. */
function interpolateTimesFromEnd(endMs: number, count: number, rateHz: number): Float64Array {
  const out = new Float64Array(count);
  const endSec = endMs / 1000;
  for (let i = 0; i < count; i++) out[i] = endSec - (count - 1 - i) / rateHz;
  return out;
}

export class MuseDeviceManager {
  readonly eeg: RingBuffer[] = Array.from({ length: MAX_EEG_CHANNELS }, () => new RingBuffer(EEG_CAPACITY));
  /** 0.1-40Hz bandpassed EEG for display — raw `eeg` above is left untouched for recording. */
  readonly eegFiltered: RingBuffer[] = Array.from(
    { length: MAX_EEG_CHANNELS },
    () => new RingBuffer(EEG_CAPACITY),
  );
  readonly acc: RingBuffer[] = Array.from({ length: 3 }, () => new RingBuffer(MOTION_CAPACITY));
  readonly gyro: RingBuffer[] = Array.from({ length: 3 }, () => new RingBuffer(MOTION_CAPACITY));
  /** "ppg"/optical channels — 3 fixed for classic PPG, up to 16 (preset-dependent) for Athena optical. */
  readonly ppg: RingBuffer[] = Array.from(
    { length: ATHENA_MAX_OPTICAL_CHANNELS },
    () => new RingBuffer(PPG_CAPACITY),
  );

  private protocol: MuseProtocol | null = null;
  private classicClient: MuseClient | null = null;
  private athenaClient: MuseAthenaClient | null = null;
  private pickedDevice: BluetoothDevice | null = null;
  private pickedGatt: BluetoothRemoteGATTServer | null = null;
  private subs: Subscription[] = [];

  private _state: MuseConnectionState = "disconnected";
  private _batteryLevel: number | null = null;
  private _activeEegChannels = 0;
  private _activeOpticalChannels = 0;
  private _streamStartSec: number | null = null;
  private eegFilters: BandpassFilter[] = [];

  // muse-jsx's Athena client timestamps a whole BLE packet once and reuses it for every
  // sample within that packet, so consecutive accGyroReadings/opticalReadings emissions
  // arrive with identical `timestamp`s — plotted as-is, that stacks 2-3 samples on the same
  // x-coordinate before jumping to the next cluster. These track position-within-packet so
  // we can spread them back out to real, evenly-spaced times.
  private lastAccGyroRawMs: number | null = null;
  private accGyroGroupIndex = 0;
  private lastOpticalRawMs: number | null = null;
  private opticalGroupIndex = 0;

  private mockActive = false;
  private mockDeviceName: string | null = null;
  private mockTimers: ReturnType<typeof setInterval>[] = [];

  private batteryListeners = new Set<(level: number) => void>();
  private disconnectListeners = new Set<() => void>();
  private rawSampleListeners = new Set<(event: RawSampleEvent) => void>();

  get state(): MuseConnectionState {
    return this._state;
  }

  get deviceName(): string | null {
    return this.mockActive ? this.mockDeviceName : (this.pickedDevice?.name ?? null);
  }

  get batteryLevel(): number | null {
    return this._batteryLevel;
  }

  get activeEegChannels(): number {
    return this._activeEegChannels;
  }

  get activeOpticalChannels(): number {
    return this._activeOpticalChannels;
  }

  /** Epoch seconds when streaming actually started — used to show absolute elapsed time on charts. */
  get streamStartSec(): number | null {
    return this._streamStartSec;
  }

  get eegChannelLabels(): readonly string[] {
    if (this.protocol === "athena") return ATHENA_EEG_CHANNEL_LABELS;
    return CLASSIC_EEG_CHANNEL_LABELS.slice(0, this._activeEegChannels || 4);
  }

  get opticalChannelLabels(): string[] {
    if (this.protocol === "athena") {
      // Empty (not a guessed default) until the first real reading locks in the actual count —
      // showing a guess and then correcting it would tear down and recreate the PPG chart.
      return this._activeOpticalChannels > 0 ? selectOpticsChannels(this._activeOpticalChannels) : [];
    }
    return [...CLASSIC_PPG_CHANNEL_LABELS];
  }

  bufferFor(group: ChannelGroup, channel: number): RingBuffer {
    switch (group) {
      case "eeg":
        return this.eeg[channel];
      case "acc":
        return this.acc[channel];
      case "gyro":
        return this.gyro[channel];
      case "ppg":
        return this.ppg[channel];
    }
  }

  /**
   * Opens the native Web Bluetooth chooser and auto-detects Classic vs Athena from the
   * advertised name (Muse's own convention: "Muse-XXXX" vs "MuseS-XXXX"). In mock mode
   * there's no real name to detect from, so the protocol is passed in explicitly.
   */
  async pickDevice(options?: { mock?: MuseProtocol }): Promise<{ name: string | null; protocol: MuseProtocol }> {
    if (options?.mock) {
      const protocol = options.mock;
      this.protocol = protocol;
      this.mockActive = true;
      this.mockDeviceName = protocol === "athena" ? "MuseS-Athena-MOCK" : "Muse-MOCK";
      this._state = "device-picked";
      return { name: this.mockDeviceName, protocol };
    }

    this.mockActive = false;
    this._state = "picking-device";
    let device: BluetoothDevice;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [MUSE_SERVICE], namePrefix: "Muse" }],
        optionalServices: [MUSE_SERVICE],
      });
    } catch (err) {
      this._state = "disconnected";
      throw err;
    }
    device.addEventListener("gattserverdisconnected", () => this.handleDisconnected());
    this.pickedDevice = device;
    this.pickedGatt = await device.gatt!.connect();
    const name = device.name ?? null;
    const protocol = detectProtocolFromName(name);
    this.protocol = protocol;
    this._state = "device-picked";
    return { name, protocol };
  }

  async startClassicStreaming(enableAux: boolean, enablePpg: boolean): Promise<void> {
    this.assertDevicePicked();
    this._state = "starting-stream";
    this._activeEegChannels = enableAux ? 5 : 4;
    this._activeOpticalChannels = enablePpg ? 3 : 0;

    if (this.mockActive) {
      this.startMockStreaming();
      this.beginStreaming();
      return;
    }

    const client = new MuseClient();
    client.enableAux = enableAux;
    client.enablePpg = enablePpg;
    await client.connect(this.pickedGatt!);
    this.classicClient = client;
    this.wireClassicSubscriptions(client, enablePpg);
    await client.start();
    this.beginStreaming();
  }

  async startAthenaStreaming(preset: AthenaPreset): Promise<void> {
    this.assertDevicePicked();
    this._state = "starting-stream";
    this._activeEegChannels = 8;

    if (this.mockActive) {
      // Mock never receives a real reading to lock the count in from, so it needs a guess.
      this._activeOpticalChannels ||= 4;
      this.startMockStreaming();
      this.beginStreaming();
      return;
    }

    // Real channel count is preset-dependent and only known once the first optical reading
    // arrives (locked in there — see wireAthenaSubscriptions); left at 0/unknown until then
    // so the PPG chart doesn't render with a guess and then get torn down to correct it.
    this._activeOpticalChannels = 0;

    const client = new MuseAthenaClient();
    await client.connect(this.pickedGatt!);
    this.athenaClient = client;
    this.wireAthenaSubscriptions(client);
    await client.start(preset);
    this.beginStreaming();
  }

  disconnectDevice(): void {
    if (this.mockActive) {
      this.stopMockStreaming();
      this.handleDisconnected();
      return;
    }
    for (const sub of this.subs) sub.unsubscribe();
    this.subs = [];
    this.classicClient?.disconnect();
    this.athenaClient?.disconnect();
    if (this.pickedGatt?.connected) this.pickedGatt.disconnect();
    this.handleDisconnected();
  }

  onBattery(fn: (level: number) => void): Unsubscribe {
    this.batteryListeners.add(fn);
    return () => this.batteryListeners.delete(fn);
  }

  onDisconnect(fn: () => void): Unsubscribe {
    this.disconnectListeners.add(fn);
    return () => this.disconnectListeners.delete(fn);
  }

  /** Fires for every raw (unfiltered) sample batch as it's pushed into a ring buffer — the
   * recording engine's only correct data source (see RawSampleEvent doc comment). */
  onRawSample(fn: (event: RawSampleEvent) => void): Unsubscribe {
    this.rawSampleListeners.add(fn);
    return () => this.rawSampleListeners.delete(fn);
  }

  private assertDevicePicked(): void {
    if (this._state !== "device-picked") {
      throw new Error(`Cannot start streaming while in state "${this._state}"`);
    }
  }

  private beginStreaming(): void {
    this._state = "streaming";
    this._streamStartSec = Date.now() / 1000;
    this.eegFilters = Array.from({ length: MAX_EEG_CHANNELS }, () => new BandpassFilter(NOMINAL_RATE_HZ.eeg));
    this.lastAccGyroRawMs = null;
    this.accGyroGroupIndex = 0;
    this.lastOpticalRawMs = null;
    this.opticalGroupIndex = 0;
  }

  private handleDisconnected(): void {
    this._state = "disconnected";
    this.classicClient = null;
    this.athenaClient = null;
    this.pickedDevice = null;
    this.pickedGatt = null;
    this._activeEegChannels = 0;
    this._activeOpticalChannels = 0;
    this._batteryLevel = null;
    this._streamStartSec = null;
    for (const fn of this.disconnectListeners) fn();
  }

  private setBattery(level: number): void {
    this._batteryLevel = level;
    for (const fn of this.batteryListeners) fn(level);
  }

  private emitRaw(group: ChannelGroup, channel: number, timesSec: Float64Array, values: Float32Array): void {
    if (this.rawSampleListeners.size === 0) return;
    const event: RawSampleEvent = { group, channel, timesSec, values };
    for (const fn of this.rawSampleListeners) fn(event);
  }

  private pushEegReading(channel: number, timestampMs: number, samples: number[]): void {
    if (channel >= this.eeg.length) return;
    const times = interpolateTimesFromEnd(timestampMs, samples.length, NOMINAL_RATE_HZ.eeg);
    this.eeg[channel].pushMany(times, samples);
    this.emitRaw("eeg", channel, times, Float32Array.from(samples));
    const filter = this.eegFilters[channel];
    if (filter) {
      const filtered = samples.map((s) => filter.process(s));
      this.eegFiltered[channel].pushMany(times, filtered);
    }
  }

  private pushPpgReading(channel: number, timestampMs: number, samples: number[]): void {
    if (channel >= this.ppg.length) return;
    const times = interpolateTimesFromEnd(timestampMs, samples.length, NOMINAL_RATE_HZ.ppg);
    this.ppg[channel].pushMany(times, samples);
    this.emitRaw("ppg", channel, times, Float32Array.from(samples));
  }

  private pushMotionBatch(target: RingBuffer[], samples: MotionAxisSample[], group: "acc" | "gyro"): void {
    const times = interpolateTimesFromEnd(Date.now(), samples.length, NOMINAL_RATE_HZ[group]);
    const axes: (keyof MotionAxisSample)[] = ["x", "y", "z"];
    axes.forEach((axis, i) => {
      const values = new Float32Array(samples.length);
      samples.forEach((s, si) => (values[si] = s[axis]));
      target[i].pushMany(times, values);
      this.emitRaw(group, i, times, values);
    });
  }

  // --- Classic (MuseClient) wiring ------------------------------------------

  private wireClassicSubscriptions(client: MuseClient, enablePpg: boolean): void {
    this.subs.push(
      client.connectionStatus.subscribe((connected) => {
        if (!connected) this.handleDisconnected();
      }),
    );
    this.subs.push(client.eegReadings.subscribe((r) => this.pushEegReading(r.electrode, r.timestamp, r.samples)));
    this.subs.push(client.accelerometerData.subscribe((a) => this.pushMotionBatch(this.acc, a.samples, "acc")));
    this.subs.push(client.gyroscopeData.subscribe((g) => this.pushMotionBatch(this.gyro, g.samples, "gyro")));
    this.subs.push(client.telemetryData.subscribe((t) => this.setBattery(t.batteryLevel)));
    if (enablePpg) {
      this.subs.push(
        client.ppgReadings.subscribe((r) => this.pushPpgReading(r.ppgChannel, r.timestamp, r.samples)),
      );
    }
  }

  // --- Athena (MuseAthenaClient) wiring --------------------------------------

  private wireAthenaSubscriptions(client: MuseAthenaClient): void {
    this.subs.push(
      client.connectionStatus.subscribe((connected) => {
        if (!connected) this.handleDisconnected();
      }),
    );
    this.subs.push(client.eegReadings.subscribe((r) => this.pushEegReading(r.electrode, r.timestamp, r.samples)));
    this.subs.push(
      client.accGyroReadings.subscribe((r) => {
        if (r.timestamp === this.lastAccGyroRawMs) {
          this.accGyroGroupIndex++;
        } else {
          this.lastAccGyroRawMs = r.timestamp;
          this.accGyroGroupIndex = 0;
        }
        const tSec = r.timestamp / 1000 + this.accGyroGroupIndex / NOMINAL_RATE_HZ.acc;
        const oneTime = Float64Array.of(tSec);
        if (r.acc) {
          this.acc[0].push(tSec, r.acc.x);
          this.acc[1].push(tSec, r.acc.y);
          this.acc[2].push(tSec, r.acc.z);
          this.emitRaw("acc", 0, oneTime, Float32Array.of(r.acc.x));
          this.emitRaw("acc", 1, oneTime, Float32Array.of(r.acc.y));
          this.emitRaw("acc", 2, oneTime, Float32Array.of(r.acc.z));
        }
        if (r.gyro) {
          this.gyro[0].push(tSec, r.gyro.x);
          this.gyro[1].push(tSec, r.gyro.y);
          this.gyro[2].push(tSec, r.gyro.z);
          this.emitRaw("gyro", 0, oneTime, Float32Array.of(r.gyro.x));
          this.emitRaw("gyro", 1, oneTime, Float32Array.of(r.gyro.y));
          this.emitRaw("gyro", 2, oneTime, Float32Array.of(r.gyro.z));
        }
      }),
    );
    this.subs.push(
      client.opticalReadings.subscribe((r) => {
        // Lock in on the first reading and never touch it again for the rest of this stream —
        // reacting to every reading's length here previously caused the PPG chart to be torn
        // down and rebuilt (a visible "blink") whenever a reading's length differed even
        // transiently, which shouldn't happen for a fixed preset but evidently did.
        if (this._activeOpticalChannels === 0 && r.samples.length > 0) {
          this._activeOpticalChannels = r.samples.length;
        }
        if (r.timestamp === this.lastOpticalRawMs) {
          this.opticalGroupIndex++;
        } else {
          this.lastOpticalRawMs = r.timestamp;
          this.opticalGroupIndex = 0;
        }
        const tSec = r.timestamp / 1000 + this.opticalGroupIndex / NOMINAL_RATE_HZ.ppg;
        const oneTime = Float64Array.of(tSec);
        r.samples.forEach((v, i) => {
          if (i < this.ppg.length) {
            this.ppg[i].push(tSec, v);
            this.emitRaw("ppg", i, oneTime, Float32Array.of(v));
          }
        });
      }),
    );
    this.subs.push(
      client.batteryData.subscribe((b) => {
        // AthenaBatteryData.values documents "10 battery values" but the current parser only
        // ever populates index 0 (percentage, same 1/512 scale as classic's TelemetryData).
        const level = b.values[0];
        if (typeof level === "number") this.setBattery(level);
      }),
    );
  }

  // --- Mock mode --------------------------------------------------------

  private startMockStreaming(): void {
    this.setBattery(87);
    const t0 = Date.now();
    const eegChannels = this._activeEegChannels;
    const opticalChannels = this._activeOpticalChannels;

    this.mockTimers.push(
      setInterval(() => {
        const now = Date.now();
        const batch = Math.max(1, Math.round(NOMINAL_RATE_HZ.eeg * 0.02));
        for (let ch = 0; ch < eegChannels; ch++) {
          const samples = new Array<number>(batch);
          const isAux = ch >= 4;
          for (let i = 0; i < batch; i++) {
            const t = (now - t0) / 1000 + i / NOMINAL_RATE_HZ.eeg;
            const amplitude = isAux ? 2 : 25;
            samples[i] = amplitude * Math.sin(2 * Math.PI * 10 * t + ch) + (Math.random() - 0.5) * 8;
          }
          this.pushEegReading(ch, now, samples);
        }
      }, 20),
    );

    this.mockTimers.push(
      setInterval(() => {
        const t = (Date.now() - t0) / 1000;
        const samples: MotionAxisSample[] = [
          {
            x: 0.05 * Math.sin(2 * Math.PI * 0.2 * t) + (Math.random() - 0.5) * 0.01,
            y: 0.05 * Math.sin(2 * Math.PI * 0.15 * t + 1) + (Math.random() - 0.5) * 0.01,
            z: 1 + 0.02 * Math.sin(2 * Math.PI * 0.1 * t + 2) + (Math.random() - 0.5) * 0.01,
          },
        ];
        this.pushMotionBatch(this.acc, samples, "acc");
      }, 58),
    );

    this.mockTimers.push(
      setInterval(() => {
        const t = (Date.now() - t0) / 1000;
        const samples: MotionAxisSample[] = [
          {
            x: 5 * Math.sin(2 * Math.PI * 0.3 * t) + (Math.random() - 0.5),
            y: 5 * Math.sin(2 * Math.PI * 0.25 * t + 1) + (Math.random() - 0.5),
            z: 5 * Math.sin(2 * Math.PI * 0.35 * t + 2) + (Math.random() - 0.5),
          },
        ];
        this.pushMotionBatch(this.gyro, samples, "gyro");
      }, 58),
    );

    if (opticalChannels > 0) {
      this.mockTimers.push(
        setInterval(() => {
          const now = Date.now();
          const batch = Math.max(1, Math.round(NOMINAL_RATE_HZ.ppg * 0.047));
          for (let ch = 0; ch < opticalChannels; ch++) {
            const samples = new Array<number>(batch);
            for (let i = 0; i < batch; i++) {
              const t = (now - t0) / 1000 + i / NOMINAL_RATE_HZ.ppg;
              const phase = 2 * Math.PI * 1.2 * t + ch * 0.1;
              const pulse = Math.pow(Math.max(0, Math.sin(phase)), 8);
              samples[i] = 50000 + 4000 * pulse + (Math.random() - 0.5) * 200;
            }
            this.pushPpgReading(ch, now, samples);
          }
        }, 47),
      );
    }

    this.mockTimers.push(
      setInterval(() => {
        if (this._batteryLevel != null) this.setBattery(Math.max(0, this._batteryLevel - 0.05));
      }, 5000),
    );
  }

  private stopMockStreaming(): void {
    for (const id of this.mockTimers) clearInterval(id);
    this.mockTimers = [];
  }
}
