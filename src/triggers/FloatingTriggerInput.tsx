import type { FormEvent } from "react";
import type { MuseDeviceManager } from "../device/MuseDeviceManager";
import { useTriggerStore } from "../state/triggerStore";
import { relTimeNow } from "./relTimeNow";
import type { TriggerBus } from "./TriggerBus";

interface FloatingTriggerInputProps {
  device: MuseDeviceManager;
  bus: TriggerBus;
}

/** Always-visible manual trigger control, pinned to the viewport so it stays reachable
 * without scrolling the sidebar into view during a running session. */
export function FloatingTriggerInput({ device, bus }: FloatingTriggerInputProps) {
  const manualLabel = useTriggerStore((s) => s.manualLabel);
  const setManualLabel = useTriggerStore((s) => s.setManualLabel);

  const send = (e: FormEvent) => {
    e.preventDefault();
    const label = manualLabel.trim();
    if (!label) return;
    bus.emit(label, "manual", relTimeNow(device));
  };

  return (
    <form className="floating-trigger" onSubmit={send}>
      <input
        type="text"
        placeholder="Trigger message"
        value={manualLabel}
        onChange={(e) => setManualLabel(e.target.value)}
      />
      <button type="submit" className="primary" disabled={!manualLabel.trim()}>
        Send
      </button>
    </form>
  );
}
