import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Project, BACKUP_DIR } from './project';
import { readScriptText } from './fountain';
import * as ops from './ops';

const SCRIPT = `Title: Test Film
Author: Rajiv

EXT. NEON CITY - NIGHT

Flying cars stream between the towers.

/* a writer's note, with INT. NOT A SCENE inside */

INT. ANIL'S CAR - NIGHT

ANIL (30s) grips the wheel.

ANIL
Come on.

The car BANKS hard.

EXT. ROOFTOP - NIGHT #3#

The car lands. Sparks fly.
`;

let dir: string;
let project: Project;
const file = () => path.join(dir, 'film.fountain');
const read = () => readFileSync(file(), 'utf8');
const version = () => readScriptText(read()).version;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'rjj-mcp-'));
  writeFileSync(file(), SCRIPT);
  project = new Project(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('reading', () => {
  it('lines the text up with the parser\'s scenes, skipping boneyard', () => {
    const s = readScriptText(SCRIPT);
    expect(s.scenes.map((x) => x.heading)).toHaveLength(3);
    expect(s.spans).not.toBeNull();
    expect(s.title).toBe('Test Film');
  });

  it('outlines the script with its version', async () => {
    const out = await ops.outline(project, 'film.fountain');
    expect(out).toContain(`version: ${version()}`);
    expect(out).toContain("2. INT. ANIL'S CAR - NIGHT");
    expect(out).toContain('speaking: ANIL');
  });

  it('stays inside the project folder', async () => {
    await expect(ops.outline(project, '../elsewhere.fountain')).rejects.toThrow(/outside the project/);
    await expect(ops.outline(project, 'notes.txt')).rejects.toThrow(/not a .fountain/);
  });
});

describe('editing scenes', () => {
  it('replaces one scene, keeping the rest of the file as written', async () => {
    await ops.replaceScene(project, 'film.fountain', '2', "INT. ANIL'S CAR - NIGHT\n\nANIL drives.", version());
    const text = read();
    expect(text).toContain('ANIL drives.');
    expect(text).not.toContain('grips the wheel');
    expect(text).toContain("/* a writer's note");
    expect(text).toContain('EXT. ROOFTOP - NIGHT #3#');
    expect(readScriptText(text).scenes).toHaveLength(3);
  });

  it('refuses an edit to a file that changed since it was read', async () => {
    const old = version();
    writeFileSync(file(), SCRIPT.replace('Come on.', 'Hurry.'));
    await expect(ops.replaceScene(project, 'film.fountain', '2', 'INT. X - DAY', old)).rejects.toThrow(/changed since you read it/);
    expect(read()).toContain('Hurry.');
  });

  it('refuses scene text without a heading', async () => {
    await expect(ops.replaceScene(project, 'film.fountain', '1', 'Just action.', version())).rejects.toThrow(/start with its heading/);
  });

  it('adds a scene after another, or at the start', async () => {
    await ops.insertScene(project, 'film.fountain', '3', 'EXT. SKY - NIGHT\n\nThe city falls away.', version());
    await ops.insertScene(project, 'film.fountain', '0', 'EXT. ORBIT - NIGHT\n\nStars.', version());
    const s = readScriptText(read());
    expect(s.scenes.map((x) => x.heading)).toEqual(['EXT. ORBIT - NIGHT', 'EXT. NEON CITY - NIGHT', "INT. ANIL'S CAR - NIGHT", 'EXT. ROOFTOP - NIGHT', 'EXT. SKY - NIGHT']);
  });

  it('backs up the file before writing, once per run of edits', async () => {
    await ops.setProduction(project, 'film.fountain', 'full-cg');
    await ops.setScene(project, 'film.fountain', '1', { adr: false });
    const backups = readdirSync(path.join(dir, BACKUP_DIR, 'film'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(path.join(dir, BACKUP_DIR, 'film', backups[0]), 'utf8')).toBe(SCRIPT);
  });
});

describe('the breakdown', () => {
  it('tags words as new tags for RJJ Draft to take on, joining by name and category', async () => {
    await ops.tagElement(project, 'film.fountain', '2', 'car', '3D Asset', { name: "Anil's Car" });
    await ops.tagElement(project, 'film.fountain', '3', 'car', '3d asset', { name: "ANIL'S CAR" });
    const data = readScriptText(read()).data;
    const ids = Object.keys(data.tags);
    expect(ids).toHaveLength(1);
    expect(data.tags[ids[0]]).toEqual({ name: "Anil's Car", category: '3D Asset', new: true });
    expect(data.anchors[ids[0]].map((a) => [a.scene.heading, a.text, a.n])).toEqual([["INT. ANIL'S CAR - NIGHT", 'car', 1], ['EXT. ROOFTOP - NIGHT', 'car', 0]]);
    expect(read()).toContain('/* OpenDraft plugin data');
  });

  it('counts occurrences below the heading, as RJJ Draft counts them from the heading', async () => {
    await ops.tagElement(project, 'film.fountain', '2', 'Anil', 'Cast', { occurrence: 2 });
    const data = readScriptText(read()).data;
    // One match in the heading (ANIL'S), so the second below it is the third overall.
    expect(Object.values(data.anchors)[0][0].n).toBe(2);
  });

  it('refuses words the scene does not have', async () => {
    await expect(ops.tagElement(project, 'film.fountain', '1', 'spaceship', 'Props', {})).rejects.toThrow(/not in scene 1/);
  });

  it('sets element and scene decisions, and reports them', async () => {
    await ops.setProduction(project, 'film.fountain', 'full-cg');
    await ops.tagElement(project, 'film.fountain', '2', 'car', '3D Asset', { name: 'Car' });
    await ops.tagElement(project, 'film.fountain', '2', 'ANIL', 'Cast', { occurrence: 2 });
    await ops.setElement(project, 'film.fountain', 'car', undefined, { status: 'texturing', file: 'assets/car.usd' });
    await ops.setElement(project, 'film.fountain', 'anil', 'Cast', { method: 'cg', animation: 'video-mocap', asset_type: 'character' });
    await ops.setScene(project, 'film.fountain', '3', { methods: ['led-volume'], adr: true });
    const assets = await ops.report(project, 'film.fountain', 'assets');
    expect(assets).toMatch(/\| Car \| 3D Asset \| CG model \|.*\| Texturing \| assets\/car.usd \| 2 \|/);
    expect(await ops.report(project, 'film.fountain', 'capture')).toContain('Video mocap');
    const bd = await ops.breakdown(project, 'film.fountain');
    expect(bd).toContain('EXT. ROOFTOP - NIGHT: LED volume · ADR');
    expect(bd).toContain('Full CG film');
  });

  it('keeps other plugins\' data in the block', async () => {
    writeFileSync(file(), `${SCRIPT}\n/* OpenDraft plugin data\n{"other-plugin":{"keep":1}}\n*/\n`);
    await ops.setProduction(project, 'film.fountain', 'full-cg');
    const s = readScriptText(read());
    expect(s.pluginData['other-plugin']).toEqual({ keep: 1 });
    expect(s.data.production).toBe('full-cg');
  });

  it('keeps Windows line endings', async () => {
    writeFileSync(file(), SCRIPT.replace(/\n/g, '\r\n'));
    await ops.setProduction(project, 'film.fountain', 'full-cg');
    expect(read()).not.toMatch(/[^\r]\n/);
  });
});
