import { uploadManager } from "../firebase/uploadManager";
import type { UploadJobMetadata } from "../firebase/uploadQueueStore";
import { readOpfsRecording } from "./opfsFiles";
import type { StoppedRecording } from "./RecordingController";

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Everything that should happen once a recording finishes, regardless of whether Stop was
 *  clicked locally or triggered remotely from the admin panel: download the file(s) to this
 *  machine (belt) and queue the XDF file for Firebase Storage upload (suspenders). Webcam video
 *  is only ever saved locally. Shared so both
 *  paths behave identically — see RecordingPanel.tsx and LiveSessionReporter.ts. */
export async function handleStoppedRecording(
  result: StoppedRecording,
  sessionMeta: Omit<UploadJobMetadata, "xdfSizeBytes" | "webcamSizeBytes">,
): Promise<void> {
  const file = await readOpfsRecording(result.fileName);
  downloadBlob(file, result.fileName);
  if (result.webcamFileName) {
    const webcamFile = await readOpfsRecording(result.webcamFileName);
    downloadBlob(webcamFile, result.webcamFileName);
  }

  void uploadManager.enqueue(result.fileName, result.webcamFileName, {
    ...sessionMeta,
    xdfSizeBytes: result.sizeBytes,
    webcamSizeBytes: result.webcamSizeBytes,
  });
}
