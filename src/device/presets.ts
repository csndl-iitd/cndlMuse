import type { AthenaPreset } from "muse-jsx";
import { ATHENA_PRESETS } from "muse-jsx";

/** Classic MuseClient has no free-text preset code — `start()` takes no argument and derives
 * one of p21/p20/p50 internally from these two flags, which must be set *before* `connect()`. */
export interface ClassicPresetOption {
  key: string;
  label: string;
  description: string;
  enableAux: boolean;
  enablePpg: boolean;
}

export const CLASSIC_PRESET_OPTIONS: ClassicPresetOption[] = [
  {
    key: "eeg-only",
    label: "EEG only",
    description: "4 EEG channels only. Lower power draw, no motion/PPG data.",
    enableAux: false,
    enablePpg: false,
  },
  {
    key: "eeg-aux",
    label: "EEG + AUX",
    description: "4 standard EEG channels plus the 5th AUX channel (needs the aux port populated).",
    enableAux: true,
    enablePpg: false,
  },
  {
    key: "eeg-ppg",
    label: "EEG + PPG + motion",
    description: "4 EEG channels, accelerometer, gyroscope, and PPG (3 optical channels).",
    enableAux: false,
    enablePpg: true,
  },
];

export interface AthenaPresetOption {
  code: AthenaPreset;
  label: string;
  description: string;
}

/** Descriptions taken directly from muse-jsx's own docs/ATHENA_SUPPORT.md — these are the
 * only preset codes MuseAthenaClient's command table accepts; arbitrary custom codes throw. */
const ATHENA_PRESET_DESCRIPTIONS: Record<AthenaPreset, string> = {
  p1045: "Default: 8ch EEG + accelerometer/gyroscope + optical (PPG), 256Hz EEG.",
  p1041: "Alternative configuration (per muse-jsx docs).",
  p1034: "Alternative configuration (per muse-jsx docs).",
  p1035: "Alternative configuration (per muse-jsx docs).",
  p1042: "Alternative configuration (undocumented).",
  p1044: "Alternative configuration (undocumented).",
  p1046: "Alternative configuration (undocumented).",
  p4129: "Alternative configuration (undocumented).",
  p21: "Basic configuration — reduced channel set.",
};

export const ATHENA_PRESET_OPTIONS: AthenaPresetOption[] = ATHENA_PRESETS.map((code) => ({
  code,
  label: code,
  description: ATHENA_PRESET_DESCRIPTIONS[code],
}));

export const ATHENA_DEFAULT_PRESET: AthenaPreset = "p1041";
