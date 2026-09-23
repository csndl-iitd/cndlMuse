import type { TriggerEvent, TriggerSource } from "./types";

type TriggerListener = (event: TriggerEvent) => void;
type Unsubscribe = () => void;

/**
 * Central pub/sub point every trigger source (manual button, serial, websocket) pushes into,
 * and every consumer (log panel, chart annotations) reads from. Deliberately has no knowledge
 * of devices/recording — callers compute `relTimeSec` themselves (typically from
 * `device.streamStartSec`) since that's the only place that context is available.
 */
export class TriggerBus {
  private listeners = new Set<TriggerListener>();
  private log: TriggerEvent[] = [];

  emit(label: string, source: TriggerSource, relTimeSec: number | null): TriggerEvent {
    const event: TriggerEvent = {
      id: crypto.randomUUID(),
      label,
      source,
      absTimeMs: Date.now(),
      relTimeSec,
    };
    this.log.push(event);
    for (const fn of this.listeners) fn(event);
    return event;
  }

  onTrigger(fn: TriggerListener): Unsubscribe {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getLog(): readonly TriggerEvent[] {
    return this.log;
  }

  clear(): void {
    this.log = [];
  }
}
