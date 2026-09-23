import { create } from "zustand";
import type { MuseConnectionState, MuseProtocol } from "../device/types";

export type TimeWindowSec = 10 | 30 | 60;
export type YScaleMode = "auto" | "manual";

const MAX_EEG_CHANNELS = 8; // Athena's ceiling; classic just won't populate the higher indices

interface SessionState {
  experimentName: string;
  subjectName: string;
  subjectId: string;
  sessionId: string;
  setField: (field: "experimentName" | "subjectName" | "subjectId" | "sessionId", value: string) => void;

  connectionState: MuseConnectionState;
  deviceName: string | null;
  protocol: MuseProtocol | null;
  presetCode: string | null;
  batteryLevel: number | null;
  connectionError: string | null;
  setConnectionState: (s: MuseConnectionState) => void;
  setDevice: (name: string | null, protocol: MuseProtocol) => void;
  setPresetCode: (code: string | null) => void;
  setBatteryLevel: (level: number | null) => void;
  setConnectionError: (message: string | null) => void;
  resetConnection: () => void;

  visibleEegChannels: Set<number>;
  showAcc: boolean;
  showGyro: boolean;
  showPpg: boolean;
  toggleEegChannel: (index: number) => void;
  toggleGroup: (group: "acc" | "gyro" | "ppg") => void;

  timeWindowSec: TimeWindowSec;
  setTimeWindowSec: (sec: TimeWindowSec) => void;

  yScaleMode: YScaleMode;
  manualYMin: number;
  manualYMax: number;
  setYScaleMode: (mode: YScaleMode) => void;
  setManualYRange: (min: number, max: number) => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  experimentName: "",
  subjectName: "",
  subjectId: "",
  sessionId: "",
  setField: (field, value) => set({ [field]: value } as Partial<SessionState>),

  connectionState: "disconnected",
  deviceName: null,
  protocol: null,
  presetCode: null,
  batteryLevel: null,
  connectionError: null,
  setConnectionState: (s) => set({ connectionState: s }),
  setDevice: (name, protocol) => set({ deviceName: name, protocol }),
  setPresetCode: (code) => set({ presetCode: code }),
  setBatteryLevel: (level) => set({ batteryLevel: level }),
  setConnectionError: (message) => set({ connectionError: message }),
  resetConnection: () =>
    set({
      connectionState: "disconnected",
      deviceName: null,
      protocol: null,
      presetCode: null,
      batteryLevel: null,
    }),

  visibleEegChannels: new Set(Array.from({ length: MAX_EEG_CHANNELS }, (_, i) => i)),
  showAcc: true,
  showGyro: true,
  showPpg: true,
  toggleEegChannel: (index) =>
    set((state) => {
      const next = new Set(state.visibleEegChannels);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return { visibleEegChannels: next };
    }),
  toggleGroup: (group) =>
    set((state) => {
      if (group === "acc") return { showAcc: !state.showAcc };
      if (group === "gyro") return { showGyro: !state.showGyro };
      return { showPpg: !state.showPpg };
    }),

  timeWindowSec: 10,
  setTimeWindowSec: (sec) => set({ timeWindowSec: sec }),

  yScaleMode: "auto",
  manualYMin: -100,
  manualYMax: 100,
  setYScaleMode: (mode) => set({ yScaleMode: mode }),
  setManualYRange: (min, max) => set({ manualYMin: min, manualYMax: max }),
}));
