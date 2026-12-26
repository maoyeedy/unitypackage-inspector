/** What a drop holds: files, and the packages inside dropped folders. No DOM, no Svelte. */

/** The part of a FileSystemEntry used here; the browser's entries satisfy it. */
export interface DropEntry {
  isDirectory: boolean;
  name: string;
  file?(done: (file: File) => void, failed: (error: unknown) => void): void;
  createReader?(): {
    readEntries(done: (entries: DropEntry[]) => void, failed: (error: unknown) => void): void;
  };
}

export interface Dropped {
  files: File[];
  /** Dropped folders that held no package. */
  emptyFolders: number;
}

const fileOf = (entry: DropEntry): Promise<File> =>
  new Promise((resolve, reject) => entry.file!(resolve, reject));

async function packagesIn(folder: DropEntry, found: File[]): Promise<void> {
  const reader = folder.createReader!();
  // A reader hands out its entries in batches, the last of them empty.
  for (;;) {
    const batch = await new Promise<DropEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return;
    for (const entry of batch) {
      if (entry.isDirectory) await packagesIn(entry, found);
      else if (entry.name.toLowerCase().endsWith(".unitypackage")) found.push(await fileOf(entry));
    }
  }
}

/** A dropped file is taken whatever it is, so that the page can say what is wrong with it. */
export async function droppedFiles(entries: readonly DropEntry[]): Promise<Dropped> {
  const files: File[] = [];
  let emptyFolders = 0;
  for (const entry of entries) {
    if (!entry.isDirectory) {
      files.push(await fileOf(entry));
      continue;
    }
    const before = files.length;
    await packagesIn(entry, files);
    if (files.length === before) emptyFolders += 1;
  }
  return { files, emptyFolders };
}
