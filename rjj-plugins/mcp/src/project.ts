/**
 * The project folder this server works in, and the only place it reads or
 * writes. Every write keeps the file's previous version in a backup folder
 * first, and replaces the file in one step so a reader never sees half of it.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const BACKUP_DIR = '.rjj-draft-backups';
/** How many earlier versions of each script are kept. */
export const BACKUPS_KEPT = 30;
/** Edits this close together share one backup. */
const BURST_MS = 2 * 60 * 1000;
const SCRIPT_EXT = /\.fountain$/i;

export class Project {
  readonly root: string;
  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** A script's full path from the name a tool was given — never outside the project folder. */
  resolve(name: string): string {
    const clean = name.trim().replace(/\\/g, '/');
    if (!clean) throw new Error('Name a script (see list_scripts).');
    const full = path.resolve(this.root, clean);
    const rel = path.relative(this.root, full);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`"${name}" is outside the project folder (${this.root}).`);
    if (rel.split(path.sep).includes(BACKUP_DIR)) throw new Error('Backups are read-only here; open them in RJJ Draft or a text editor.');
    if (!SCRIPT_EXT.test(full)) throw new Error(`"${name}" is not a .fountain file.`);
    return full;
  }

  /** The name a tool shows for a path: relative to the project, with forward slashes. */
  nameOf(full: string): string {
    return path.relative(this.root, full).split(path.sep).join('/');
  }

  /** Every .fountain file in the project, in subfolders too (backups and hidden folders left out). */
  async scripts(): Promise<Array<{ name: string; bytes: number; modified: string }>> {
    const out: Array<{ name: string; bytes: number; modified: string }> = [];
    const walk = async (dir: string, depth: number) => {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory() && depth < 6) await walk(full, depth + 1);
        else if (e.isFile() && SCRIPT_EXT.test(e.name)) {
          const st = await fs.stat(full);
          out.push({ name: this.nameOf(full), bytes: st.size, modified: st.mtime.toISOString() });
        }
      }
    };
    await walk(this.root, 0);
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async read(full: string): Promise<string> {
    try {
      return await fs.readFile(full, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`No script "${this.nameOf(full)}" (see list_scripts).`);
      throw err;
    }
  }

  /**
   * Writes the script, after copying what is there now to the backup folder.
   * Refuses when the file changed since `expected` was read, so a change made
   * meanwhile — in RJJ Draft or anywhere else — is never written over.
   */
  async write(full: string, text: string, expected: string): Promise<string> {
    const current = await this.read(full);
    if (current !== expected) throw new Error('The script changed while this edit was being made. Read it again and redo the edit.');
    const backup = await this.backup(full, current);
    const tmp = `${full}.rjj-tmp-${process.pid}`;
    await fs.writeFile(tmp, text, 'utf8');
    await fs.rename(tmp, full);
    return backup;
  }

  private async backup(full: string, text: string): Promise<string> {
    const rel = this.nameOf(full);
    const dir = path.join(this.root, BACKUP_DIR, rel.replace(SCRIPT_EXT, ''));
    await fs.mkdir(dir, { recursive: true });
    // A run of edits (an agent tagging twenty elements) keeps one backup: the
    // file as it was before the run began.
    const newest = (await fs.readdir(dir)).filter((f) => SCRIPT_EXT.test(f)).sort().at(-1);
    if (newest) {
      const st = await fs.stat(path.join(dir, newest));
      if (Date.now() - st.mtimeMs < BURST_MS) return this.nameOf(path.join(dir, newest));
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(dir, `${stamp}.fountain`);
    await fs.writeFile(file, text, 'utf8');
    const old = (await fs.readdir(dir)).filter((f) => SCRIPT_EXT.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - BACKUPS_KEPT))) await fs.rm(path.join(dir, f), { force: true });
    return this.nameOf(file);
  }
}
