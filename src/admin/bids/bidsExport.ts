import type { FirebaseApp } from "firebase/app";
import JSZip from "jszip";
import { downloadRecordingFile } from "../../firebase/storage";
import type { SessionDoc } from "../../firebase/firestore";
import { writeEdf, type EdfChannel } from "./edfWriter";
import { parseXdf } from "./xdfReader";

/** Alphanumeric-only, BIDS label rules (no underscores/hyphens/spaces inside a label). */
function bidsLabel(value: string, fallback: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9]/g, "");
  return cleaned || fallback;
}

function tsvEscape(value: string): string {
  return value.replace(/\t/g, " ").replace(/\n/g, " ");
}

function buildDatasetDescription(): string {
  return JSON.stringify(
    {
      Name: "CndlMuse recordings",
      BIDSVersion: "1.9.0",
      DatasetType: "raw",
      GeneratedBy: [{ Name: "CndlMuse admin export", Version: "1" }],
    },
    null,
    2,
  );
}

function buildParticipantsTsv(sessions: SessionDoc[]): string {
  const seen = new Map<string, string>(); // subject label -> subjectName
  for (const s of sessions) {
    const label = bidsLabel(s.subjectId, s.id.slice(0, 8));
    if (!seen.has(label)) seen.set(label, s.subjectName || "n/a");
  }
  const rows = [["participant_id", "subject_name"].join("\t")];
  for (const [label, name] of seen) rows.push([`sub-${label}`, tsvEscape(name)].join("\t"));
  return rows.join("\n") + "\n";
}

function buildChannelsTsv(channels: EdfChannel[], otherStreamNames: string[]): string {
  const rows = [["name", "type", "units", "sampling_frequency"].join("\t")];
  for (const ch of channels) {
    rows.push([ch.label, "EEG", ch.unit || "uV", String(ch.sampleRateHz)].join("\t"));
  }
  // Non-EEG streams (ACC/GYRO/PPG) aren't in the EDF itself (irregular rate, see sourcedata/)
  // but are still worth documenting here so channels.tsv reflects everything this session
  // actually recorded, per BIDS's own recommendation to list all acquired channels.
  for (const name of otherStreamNames) {
    rows.push([name, "MISC", "n/a", "n/a"].join("\t"));
  }
  return rows.join("\n") + "\n";
}

function buildEegJson(channels: EdfChannel[], recordingDurationSec: number, taskName: string): string {
  return JSON.stringify(
    {
      TaskName: taskName,
      SamplingFrequency: channels[0]?.sampleRateHz ?? 256,
      EEGChannelCount: channels.length,
      EEGReference: "n/a",
      PowerLineFrequency: "n/a",
      SoftwareFilters: "n/a",
      RecordingDuration: recordingDurationSec,
      RecordingType: "continuous",
      Manufacturer: "Interaxon",
      ManufacturersModelName: "Muse",
    },
    null,
    2,
  );
}

function buildEventsTsv(markerTimes: number[], markerLabels: string[], startEpochSec: number): string {
  const rows = [["onset", "duration", "trial_type"].join("\t")];
  for (let i = 0; i < markerTimes.length; i++) {
    rows.push([(markerTimes[i] - startEpochSec).toFixed(4), "0", tsvEscape(markerLabels[i])].join("\t"));
  }
  return rows.join("\n") + "\n";
}

function buildStreamCsv(times: number[], values: number[], channelCount: number, labels: string[]): string {
  const rows = [["time_sec", ...labels].join(",")];
  const sampleCount = channelCount > 0 ? times.length : 0;
  for (let i = 0; i < sampleCount; i++) {
    const row = [times[i].toFixed(6)];
    for (let c = 0; c < channelCount; c++) row.push(String(values[i * channelCount + c] ?? ""));
    rows.push(row.join(","));
  }
  return rows.join("\n") + "\n";
}

export interface ExportProgress {
  current: number;
  total: number;
  fileName: string;
}

/** Fetches, converts, and zips the selected sessions into a BIDS-structured dataset (EEG only —
 *  see the plan's scope note: ACC/GYRO/PPG and webcam are included as sourcedata/, not typed
 *  BIDS entities). Returns the zip as a Blob ready to download. */
export async function exportSessionsAsBids(
  app: FirebaseApp,
  sessions: SessionDoc[],
  onProgress?: (p: ExportProgress) => void,
): Promise<Blob> {
  const zip = new JSZip();
  zip.file("dataset_description.json", buildDatasetDescription());
  zip.file("participants.tsv", buildParticipantsTsv(sessions));
  zip.file(
    "participants.json",
    JSON.stringify({ subject_name: { Description: "Participant name as entered at recording time" } }, null, 2),
  );

  for (let i = 0; i < sessions.length; i++) {
    const session = sessions[i];
    onProgress?.({ current: i + 1, total: sessions.length, fileName: session.xdfPath });
    if (session.filesDeletedAt) continue; // Storage files no longer exist — skip, doc stays as a log entry.

    const xdfBytes = await downloadRecordingFile(app, session.xdfPath);
    const xdf = parseXdf(xdfBytes);

    const subjectLabel = bidsLabel(session.subjectId, session.id.slice(0, 8));
    const sessionLabel = bidsLabel(session.sessionId, "1");
    const taskLabel = bidsLabel(session.experimentName, "task");
    const basename = `sub-${subjectLabel}_ses-${sessionLabel}_task-${taskLabel}`;
    const eegDir = `sub-${subjectLabel}/ses-${sessionLabel}/eeg`;
    const sourceDir = `sourcedata/sub-${subjectLabel}/ses-${sessionLabel}`;

    const eegChannels: EdfChannel[] = [];
    const otherStreamNames: string[] = [];
    let markerTimes: number[] = [];
    let markerLabels: string[] = [];
    let recordingStartSec = Infinity;
    let recordingEndSec = -Infinity;

    const grouped = new Map<string, { name: string; times: number[]; values: number[] }[]>();

    for (const stream of xdf.streams.values()) {
      if (stream.channelFormat === "string") {
        markerTimes = stream.times;
        markerLabels = stream.stringValues;
        continue;
      }
      if (stream.times.length === 0) continue;
      recordingStartSec = Math.min(recordingStartSec, stream.times[0]);
      recordingEndSec = Math.max(recordingEndSec, stream.times[stream.times.length - 1]);

      if (stream.type === "EEG") {
        eegChannels.push({
          label: stream.channelLabels[0] ?? stream.name,
          unit: stream.unit ?? "uV",
          sampleRateHz: stream.nominalSrateHz || 256,
          times: Float64Array.from(stream.times),
          values: Float32Array.from(stream.values),
        });
      } else {
        otherStreamNames.push(stream.name);
        const groupKey = stream.type; // Accelerometer / Gyroscope / Optical
        const list = grouped.get(groupKey) ?? [];
        list.push({ name: stream.channelLabels[0] ?? stream.name, times: stream.times, values: stream.values });
        grouped.set(groupKey, list);
      }
    }

    if (eegChannels.length > 0 && Number.isFinite(recordingStartSec) && Number.isFinite(recordingEndSec)) {
      const edfBytes = writeEdf(eegChannels, recordingStartSec, recordingEndSec);
      zip.file(`${eegDir}/${basename}_eeg.edf`, edfBytes);
      zip.file(
        `${eegDir}/${basename}_eeg.json`,
        buildEegJson(eegChannels, recordingEndSec - recordingStartSec, taskLabel),
      );
      zip.file(`${eegDir}/${basename}_channels.tsv`, buildChannelsTsv(eegChannels, otherStreamNames));
      zip.file(`${eegDir}/${basename}_events.tsv`, buildEventsTsv(markerTimes, markerLabels, recordingStartSec));
    }

    for (const [groupKey, streamList] of grouped) {
      const suffix = groupKey.toLowerCase();
      // Each stream in the group is single-channel (this app's own XDF convention), sharing a
      // common (if not perfectly aligned) timebase — write one CSV per axis/channel rather than
      // forcing them onto one shared time column none of them individually match exactly.
      for (const s of streamList) {
        zip.file(`${sourceDir}/${basename}_${suffix}-${bidsLabel(s.name, "ch")}.csv`, buildStreamCsv(s.times, s.values, 1, [s.name]));
      }
    }

    if (session.webcamPath && !session.filesDeletedAt) {
      try {
        const webcamBytes = await downloadRecordingFile(app, session.webcamPath);
        zip.file(`${sourceDir}/${basename}_webcam.webm`, webcamBytes);
      } catch {
        // Webcam file missing/unreadable shouldn't fail the whole export — EEG data matters most.
      }
    }
  }

  return zip.generateAsync({ type: "blob" });
}
