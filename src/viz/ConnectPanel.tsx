import type { AthenaPreset } from "muse-jsx";
import { useEffect, useState } from "react";
import type { MuseDeviceManager } from "../device/MuseDeviceManager";
import { ATHENA_DEFAULT_PRESET, ATHENA_PRESET_OPTIONS, CLASSIC_PRESET_OPTIONS } from "../device/presets";
import { useSessionStore } from "../state/sessionStore";

interface ConnectPanelProps {
  device: MuseDeviceManager;
}

const WEB_BLUETOOTH_SUPPORTED = typeof navigator !== "undefined" && "bluetooth" in navigator;

export function ConnectPanel({ device }: ConnectPanelProps) {
  const connectionState = useSessionStore((s) => s.connectionState);
  const deviceName = useSessionStore((s) => s.deviceName);
  const protocol = useSessionStore((s) => s.protocol);
  const presetCode = useSessionStore((s) => s.presetCode);
  const batteryLevel = useSessionStore((s) => s.batteryLevel);
  const connectionError = useSessionStore((s) => s.connectionError);
  const setConnectionState = useSessionStore((s) => s.setConnectionState);
  const setDevice = useSessionStore((s) => s.setDevice);
  const setPresetCode = useSessionStore((s) => s.setPresetCode);
  const setBatteryLevel = useSessionStore((s) => s.setBatteryLevel);
  const setConnectionError = useSessionStore((s) => s.setConnectionError);
  const resetConnection = useSessionStore((s) => s.resetConnection);

  const [classicPresetKey, setClassicPresetKey] = useState(CLASSIC_PRESET_OPTIONS[0].key);
  const [athenaPreset, setAthenaPreset] = useState<AthenaPreset>(ATHENA_DEFAULT_PRESET);

  useEffect(() => {
    const offBattery = device.onBattery((level) => setBatteryLevel(level));
    const offDisconnect = device.onDisconnect(() => resetConnection());
    return () => {
      offBattery();
      offDisconnect();
    };
  }, [device, setBatteryLevel, resetConnection]);

  const pick = async (mockProtocol?: "classic" | "athena") => {
    setConnectionError(null);
    try {
      const { name, protocol: detected } = await device.pickDevice(mockProtocol ? { mock: mockProtocol } : undefined);
      setDevice(name, detected);
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectionState(device.state);
    }
  };

  const startStreaming = async () => {
    setConnectionError(null);
    try {
      if (protocol === "athena") {
        await device.startAthenaStreaming(athenaPreset);
        setPresetCode(athenaPreset);
      } else {
        const preset = CLASSIC_PRESET_OPTIONS.find((p) => p.key === classicPresetKey) ?? CLASSIC_PRESET_OPTIONS[0];
        await device.startClassicStreaming(preset.enableAux, preset.enablePpg);
        setPresetCode(preset.label);
      }
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectionState(device.state);
    }
  };

  const disconnect = () => device.disconnectDevice();

  return (
    <section className="panel">
      <h2>Device</h2>
      {!WEB_BLUETOOTH_SUPPORTED && (
        <p className="warning">
          This browser doesn&apos;t support Web Bluetooth. Use Chrome or Edge on desktop, or
          connect with mock data below for development.
        </p>
      )}
      {connectionError && <p className="error">{connectionError}</p>}

      {connectionState === "disconnected" && (
        <div>
          <div className="button-row">
            <button className="primary" onClick={() => pick()} disabled={!WEB_BLUETOOTH_SUPPORTED}>
              Scan for Muse device
            </button>
          </div>
          <p className="hint">
            Classic vs. Athena is detected automatically from the device name (Muse-XXXX vs.
            MuseS-XXXX) once you pick it from the browser&apos;s chooser.
          </p>
          <div className="button-row">
            <button onClick={() => pick("classic")}>Mock Classic</button>
            <button onClick={() => pick("athena")}>Mock Athena</button>
          </div>
        </div>
      )}

      {connectionState === "device-picked" && protocol === "classic" && (
        <div>
          <p>
            Found <strong>{deviceName}</strong> (Classic protocol)
          </p>
          <label>
            Preset
            <select value={classicPresetKey} onChange={(e) => setClassicPresetKey(e.target.value)}>
              {CLASSIC_PRESET_OPTIONS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">{CLASSIC_PRESET_OPTIONS.find((p) => p.key === classicPresetKey)?.description}</p>
          <div className="button-row">
            <button onClick={startStreaming}>Connect &amp; stream</button>
            <button onClick={disconnect}>Cancel</button>
          </div>
        </div>
      )}

      {connectionState === "device-picked" && protocol === "athena" && (
        <div>
          <p>
            Found <strong>{deviceName}</strong> (Athena protocol)
          </p>
          <label>
            Preset
            <select value={athenaPreset} onChange={(e) => setAthenaPreset(e.target.value as AthenaPreset)}>
              {ATHENA_PRESET_OPTIONS.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">{ATHENA_PRESET_OPTIONS.find((p) => p.code === athenaPreset)?.description}</p>
          <div className="button-row">
            <button onClick={startStreaming}>Connect &amp; stream</button>
            <button onClick={disconnect}>Cancel</button>
          </div>
        </div>
      )}

      {(connectionState === "starting-stream" || connectionState === "streaming") && (
        <div>
          <p>
            {connectionState === "starting-stream" ? "Starting stream from" : "Streaming from"}{" "}
            <strong>{deviceName}</strong> ({protocol}) using preset <code>{presetCode}</code>
          </p>
          <p>Battery: {batteryLevel != null ? `${Math.round(batteryLevel)}%` : "—"}</p>
          <button onClick={disconnect}>Disconnect</button>
        </div>
      )}
    </section>
  );
}
