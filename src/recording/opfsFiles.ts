const RECORDINGS_DIR = "recordings";

async function getRecordingsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(RECORDINGS_DIR, { create: true });
}

export async function readOpfsRecording(fileName: string): Promise<File> {
  const dir = await getRecordingsDir();
  const fileHandle = await dir.getFileHandle(fileName);
  return fileHandle.getFile();
}

export async function deleteOpfsRecording(fileName: string): Promise<void> {
  const dir = await getRecordingsDir();
  await dir.removeEntry(fileName).catch(() => {});
}
