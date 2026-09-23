import { create } from "zustand";
import type { TriggerEvent } from "../triggers/types";

const MAX_TRIGGERS_KEPT = 500; // bounds memory/log length for a long-running session

interface TriggerState {
  triggers: TriggerEvent[];
  addTrigger: (event: TriggerEvent) => void;
  clearTriggers: () => void;

  manualLabel: string;
  setManualLabel: (label: string) => void;

  serialBaudRate: number;
  serialConnected: boolean;
  serialError: string | null;
  setSerialBaudRate: (rate: number) => void;
  setSerialConnected: (connected: boolean) => void;
  setSerialError: (message: string | null) => void;

  websocketUrl: string;
  websocketConnected: boolean;
  websocketError: string | null;
  setWebsocketUrl: (url: string) => void;
  setWebsocketConnected: (connected: boolean) => void;
  setWebsocketError: (message: string | null) => void;
}

export const useTriggerStore = create<TriggerState>((set) => ({
  triggers: [],
  addTrigger: (event) =>
    set((state) => ({ triggers: [...state.triggers, event].slice(-MAX_TRIGGERS_KEPT) })),
  clearTriggers: () => set({ triggers: [] }),

  manualLabel: "",
  setManualLabel: (label) => set({ manualLabel: label }),

  serialBaudRate: 115200,
  serialConnected: false,
  serialError: null,
  setSerialBaudRate: (rate) => set({ serialBaudRate: rate }),
  setSerialConnected: (connected) => set({ serialConnected: connected }),
  setSerialError: (message) => set({ serialError: message }),

  websocketUrl: "",
  websocketConnected: false,
  websocketError: null,
  setWebsocketUrl: (url) => set({ websocketUrl: url }),
  setWebsocketConnected: (connected) => set({ websocketConnected: connected }),
  setWebsocketError: (message) => set({ websocketError: message }),
}));
