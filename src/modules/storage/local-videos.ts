import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** File name (NFC) to every path with that name under the root. More than one path means an ambiguous name. */
export type LocalIndex = ReadonlyMap<string, readonly string[]>;

/** Folders whose videos are not reels; skipping them keeps look-alike names out of the index. */
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'chr', 'Voices', 'Songs']);

/** Every .mp4 under `root`, indexed by file name. Only reads the directory tree. */
export async function indexLocalVideos(root: string): Promise<LocalIndex> {
  const index = new Map<string, string[]>();
  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) {
          await walk(path);
        }
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.mp4')) {
        const name = entry.name.normalize('NFC');
        index.set(name, [...(index.get(name) ?? []), path]);
      }
    }
  }
  await walk(root);
  return index;
}

/**
 * Stable id for a video known only by its file name. Names hold Mongolian letters and spaces, which an R2 key
 * may not, so the id is a hash. The same name always gives the same id, so re-importing never duplicates.
 */
export function localFileId(fileName: string): string {
  return `l${createHash('sha1').update(fileName.normalize('NFC')).digest('hex').slice(0, 24)}`;
}
