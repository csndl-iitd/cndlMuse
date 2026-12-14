// Copied from cndl-study/packages/events/src/serial.ts, which is the source of truth.
/** One byte per study event type. Codes are never reused or renumbered. */
export const serialCodes = {
  "session.start": 1,
  "session.end": 2,
  heartbeat: 3,
  edit: 4,
  paste: 5,
  "completion.probable": 6,
  snapshot: 7,
  focus: 8,
  "tool.run": 9,
  "chat.promptStart": 10,
  "chat.promptSent": 11,
  "chat.responseShown": 12,
  "chat.captureGap": 13,
  "chat.budgetExceeded": 14,
  "decision.initial": 15,
  "decision.final": 16,
  commit: 17,
  forfeit: 18,
  grade: 19,
  selfreport: 20,
  sync: 21,
  "clock.offset": 22,
  calibration: 23,
  "material.view": 24,
  "step.open": 25,
  "integrity.fileChanged": 26,
  "integrity.settingChanged": 27,
  "integrity.windowLeave": 28,
  ui: 29,
} as const;

const names = new Map<number, string>(Object.entries(serialCodes).map(([name, code]) => [code, name]));

export const serialName = (code: number): string | undefined => names.get(code);
