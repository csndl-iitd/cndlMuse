import { onValue, ref, type Database } from "firebase/database";
import { useEffect, useState } from "react";
import { getFirebaseApp } from "../firebase/config";
import { getFirebaseDatabase } from "../firebase/database";
import { ParticipantTab } from "./ParticipantTab";

export const LOW_BATTERY_THRESHOLD = 5;

export interface DeviceEntry {
  deviceName?: string;
  protocol?: string | null;
  presetCode?: string | null;
  experimentName?: string;
  subjectName?: string;
  subjectId?: string;
  sessionId?: string;
  connectionState?: string;
  batteryLevel?: number | null;
  presence?: boolean;
  recordingState?: string;
}

export function isDeviceLive(d: DeviceEntry): boolean {
  return d.presence === true && d.connectionState === "streaming";
}

export function isDeviceLowBattery(d: DeviceEntry): boolean {
  return d.batteryLevel != null && d.batteryLevel < LOW_BATTERY_THRESHOLD;
}

export function SessionsRoster() {
  const [db, setDb] = useState<Database | null>(null);
  const [devices, setDevices] = useState<Record<string, DeviceEntry>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    void getFirebaseApp().then((app) => {
      const database = getFirebaseDatabase(app);
      setDb(database);
      unsub = onValue(ref(database, "devices"), (snap) => {
        setDevices((snap.val() as Record<string, DeviceEntry>) ?? {});
      });
    });
    return () => unsub?.();
  }, []);

  useEffect(() => {
    if (selectedKey && !devices[selectedKey]) setSelectedKey(null);
  }, [devices, selectedKey]);

  const deviceKeys = Object.keys(devices);

  return (
    <div className="roster-layout">
      <div className="roster-tabs">
        {deviceKeys.length === 0 && <p className="hint">No devices have connected yet.</p>}
        {deviceKeys.map((key) => {
          const d = devices[key];
          const live = isDeviceLive(d);
          const lowBattery = isDeviceLowBattery(d);
          return (
            <button
              key={key}
              className={`roster-tab${key === selectedKey ? " roster-tab-active" : ""}${
                !live ? " roster-tab-flash" : ""
              }${lowBattery ? " roster-tab-low-battery" : ""}`}
              onClick={() => setSelectedKey(key)}
            >
              <span className="roster-tab-title">{d.deviceName || key}</span>
              <span className="roster-tab-sub">
                {d.subjectId || d.subjectName || "no session"}
                {d.batteryLevel != null && ` · ${Math.round(d.batteryLevel)}%`}
              </span>
              {d.recordingState && d.recordingState !== "idle" && (
                <span className="roster-tab-sub">recording: {d.recordingState}</span>
              )}
            </button>
          );
        })}
      </div>
      <div className="roster-detail">
        {db && selectedKey && devices[selectedKey] ? (
          <ParticipantTab db={db} deviceKey={selectedKey} device={devices[selectedKey]} />
        ) : (
          <p className="hint">Select a device.</p>
        )}
      </div>
    </div>
  );
}
