import type { MuseDeviceManager } from "../device/MuseDeviceManager";
import { useSessionStore, type TimeWindowSec } from "../state/sessionStore";

const TIME_WINDOWS: TimeWindowSec[] = [10, 30, 60];

interface ControlsPanelProps {
  device: MuseDeviceManager;
}

export function ControlsPanel({ device }: ControlsPanelProps) {
  // Re-render when the connection changes so the channel list reflects the active device.
  useSessionStore((s) => s.connectionState);
  const eegLabels = device.eegChannelLabels;
  const visibleEegChannels = useSessionStore((s) => s.visibleEegChannels);
  const toggleEegChannel = useSessionStore((s) => s.toggleEegChannel);
  const showAcc = useSessionStore((s) => s.showAcc);
  const showGyro = useSessionStore((s) => s.showGyro);
  const showPpg = useSessionStore((s) => s.showPpg);
  const toggleGroup = useSessionStore((s) => s.toggleGroup);
  const timeWindowSec = useSessionStore((s) => s.timeWindowSec);
  const setTimeWindowSec = useSessionStore((s) => s.setTimeWindowSec);
  const yScaleMode = useSessionStore((s) => s.yScaleMode);
  const setYScaleMode = useSessionStore((s) => s.setYScaleMode);
  const manualYMin = useSessionStore((s) => s.manualYMin);
  const manualYMax = useSessionStore((s) => s.manualYMax);
  const setManualYRange = useSessionStore((s) => s.setManualYRange);

  return (
    <section className="panel">
      <h2>View</h2>

      <fieldset>
        <legend>Channels</legend>
        <div className="button-row">
          {eegLabels.map((label, i) => (
            <label key={label} className="toggle">
              <input
                type="checkbox"
                checked={visibleEegChannels.has(i)}
                onChange={() => toggleEegChannel(i)}
              />
              {label}
            </label>
          ))}
          <label className="toggle">
            <input type="checkbox" checked={showAcc} onChange={() => toggleGroup("acc")} />
            ACC
          </label>
          <label className="toggle">
            <input type="checkbox" checked={showGyro} onChange={() => toggleGroup("gyro")} />
            GYRO
          </label>
          <label className="toggle">
            <input type="checkbox" checked={showPpg} onChange={() => toggleGroup("ppg")} />
            PPG/Optical
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Time window</legend>
        <div className="button-row">
          {TIME_WINDOWS.map((sec) => (
            <label key={sec} className="toggle">
              <input
                type="radio"
                name="time-window"
                checked={timeWindowSec === sec}
                onChange={() => setTimeWindowSec(sec)}
              />
              {sec}s
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>EEG y-axis scale</legend>
        <div className="button-row">
          <label className="toggle">
            <input
              type="radio"
              name="yscale-mode"
              checked={yScaleMode === "auto"}
              onChange={() => setYScaleMode("auto")}
            />
            Auto
          </label>
          <label className="toggle">
            <input
              type="radio"
              name="yscale-mode"
              checked={yScaleMode === "manual"}
              onChange={() => setYScaleMode("manual")}
            />
            Manual
          </label>
          {yScaleMode === "manual" && (
            <>
              <input
                type="number"
                value={manualYMin}
                onChange={(e) => setManualYRange(Number(e.target.value), manualYMax)}
                style={{ width: "5rem" }}
              />
              <span>to</span>
              <input
                type="number"
                value={manualYMax}
                onChange={(e) => setManualYRange(manualYMin, Number(e.target.value))}
                style={{ width: "5rem" }}
              />
              <span>µV</span>
            </>
          )}
        </div>
      </fieldset>
    </section>
  );
}
