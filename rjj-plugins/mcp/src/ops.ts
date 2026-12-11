/**
 * What each tool does, apart from the MCP wiring, so it can be tested on
 * real files. Each returns plain text for the agent to read.
 *
 * Reading is free. Changing the script text needs the `version` the agent
 * read, so an edit made in RJJ Draft meanwhile is never written over.
 * Changing the breakdown re-reads the file and changes only the breakdown.
 */
import { randomUUID } from 'node:crypto';
import type { ReportTable } from '@core/plugins/registry';
import type { ReportScene } from '@core/utils/scriptReports';
import { characterKey } from '@core/utils/nodeText';
import {
  ANIMATION_METHODS, ASSET_KINDS, ASSET_STATUSES, ELEMENT_METHODS, SCENE_METHODS, categoryNamed, assetKind, assetListReport,
  captureReport, elementEntry, elementMethod, formatPages, isVfxScene, needsAdr, needsAsset, sceneMethods, sceneTags,
  soundSpottingReport, suggestionsFor, summarize, vfxBreakdownReport, type AnimationMethod, type AssetKind, type AssetStatus,
  type BreakdownData, type ElementMethod, type SceneMethod, type Script,
} from '../../production/src/model';
import { composeScript, editBody, headingOfLine, readScriptText, sceneText, type LoadedScript } from './fountain';
import { categoriesFor, findSceneNamed, sceneRefOf, sceneSlot, sceneWords, scriptOf, wordMatches } from './breakdown';
import type { Project } from './project';

const label = (list: ReadonlyArray<{ id: string; label: string }>, id: string) => list.find((x) => x.id === id)?.label ?? id;

async function load(project: Project, name: string): Promise<{ full: string; s: LoadedScript }> {
  const full = project.resolve(name);
  return { full, s: readScriptText(await project.read(full)) };
}

/** Saves a changed breakdown (and, when given, a changed script body). */
async function save(project: Project, full: string, s: LoadedScript, data: BreakdownData, body = s.body): Promise<string> {
  const text = composeScript(body, s.pluginData, data, /\r\n/.test(s.raw));
  if (text === s.raw) return '';
  const backup = await project.write(full, text, s.raw);
  return `Saved (backup: ${backup}).`;
}

export function table(t: ReportTable): string {
  const cell = (v: string | number) => String(v).replace(/\|/g, '/').replace(/\n/g, ' ');
  const lines = [`## ${t.title}`];
  if (t.summary) lines.push(t.summary);
  if (!t.rows.length) return [...lines, '', '(nothing to list)'].join('\n');
  lines.push('', `| ${t.columns.map(cell).join(' | ')} |`, `|${t.columns.map(() => '---').join('|')}|`);
  for (const r of t.rows) lines.push(`| ${r.map(cell).join(' | ')} |`);
  return lines.join('\n');
}

const tagLine = (script: Script, id: string) => {
  const t = script.tags.find((x) => x.id === id);
  return t ? `${t.name} (${script.categories.find((c) => c.id === t.categoryId)?.name ?? '?'})` : id;
};

// ── Reading ─────────────────────────────────────────────────────────────────

export async function listScripts(project: Project): Promise<string> {
  const list = await project.scripts();
  if (!list.length) return `No .fountain files in ${project.root}.`;
  return [`Scripts in ${project.root}:`, ...list.map((f) => `- ${f.name}  (${Math.round(f.bytes / 1024)} KB, changed ${f.modified})`)].join('\n');
}

export async function outline(project: Project, name: string): Promise<string> {
  const { s } = await load(project, name);
  const script = scriptOf(s);
  const sum = summarize(script);
  const lines = [
    `# ${s.title || project.nameOf(project.resolve(name))}`,
    `version: ${s.version}`,
    `Film: ${s.data.production === 'full-cg' ? 'Full CG' : 'Live action'} · ${s.scenes.length} scenes · ${formatPages(sum.eighths)} pages · ${sum.vfxScenes} VFX scenes · ${sum.assets} 3D assets`,
    '',
  ];
  for (const sc of script.scenes) {
    const methods = sceneMethods(s.data, sc).map((m) => label(SCENE_METHODS, m));
    const tags = [...sc.tagIds].map((id) => tagLine(script, id));
    lines.push(`${sc.number}. ${sc.heading} — ${formatPages(sc.eighths)} pg${sc.speakers.length ? ` · speaking: ${sc.speakers.join(', ')}` : ''}`);
    if (methods.length || tags.length) lines.push(`   ${[methods.length ? `shot: ${methods.join(', ')}` : '', tags.length ? `tagged: ${tags.join('; ')}` : ''].filter(Boolean).join(' · ')}`);
  }
  if (!s.spans) lines.push('', 'Note: the scene headings in the text could not be lined up with the scene list, so scene edits are off for this file.');
  if (s.data.review.length) lines.push('', `${s.data.review.length} item(s) wait in RJJ Draft's Needs review list.`);
  return lines.join('\n');
}

export async function getScene(project: Project, name: string, which: string): Promise<string> {
  const { s } = await load(project, name);
  const script = scriptOf(s);
  const sc = findSceneNamed(s, which);
  const scene = script.scenes[sc.index];
  const slot = sceneSlot(s, sc);
  const tags = [...scene.tagIds].map((id) => {
    const words = (s.data.anchors[id] ?? []).filter((a) => a.scene.heading === sceneRefOf(s.scenes, sc).heading).map((a) => `"${a.text}"`);
    return `- ${tagLine(script, id)}${words.length ? `: ${words.join(', ')}` : ''}`;
  });
  return [
    `Scene ${sc.number} of ${s.scenes.length} · version: ${s.version}`,
    `Shot: ${sceneMethods(s.data, sc).map((m) => label(SCENE_METHODS, m)).join(', ') || 'not set'} · ADR: ${needsAdr(script, scene) ? 'yes' : 'no'}${slot.entry?.adr == null ? ' (suggested)' : ''} · VFX scene: ${isVfxScene(script, scene) ? 'yes' : 'no'}`,
    tags.length ? `Tagged:\n${tags.join('\n')}` : 'Tagged: nothing yet',
    '',
    '```fountain',
    s.spans ? sceneText(s, sc.index) : `${sc.heading}\n\n${sc.action}`,
    '```',
  ].join('\n');
}

export async function breakdown(project: Project, name: string): Promise<string> {
  const { s } = await load(project, name);
  const script = scriptOf(s);
  const sum = summarize(script);
  const out = [
    `# Breakdown — ${s.data.production === 'full-cg' ? 'Full CG film' : 'Live action'}`,
    `${s.scenes.length} scenes, ${sum.vfxScenes} VFX, ${sum.screenScenes} on a screen stage, ${sum.adrScenes} needing ADR, ${sum.captureScenes} needing a capture session; ${sum.assets} 3D assets (${sum.assetsApproved} approved).`,
    '',
    '## Elements',
  ];
  const tags = [...script.tags].sort((a, b) => a.categoryId.localeCompare(b.categoryId) || a.name.localeCompare(b.name));
  if (!tags.length) out.push('(no tags yet)');
  for (const t of tags) {
    const e = elementEntry(s.data, t.id);
    const scenes = script.scenes.filter((sc) => sc.tagIds.has(t.id)).map((sc) => sc.number);
    const facts = [
      `category: ${script.categories.find((c) => c.id === t.categoryId)?.name}`,
      elementMethod(script, t) ? `method: ${label(ELEMENT_METHODS, elementMethod(script, t))}` : '',
      e.anim ? `animation: ${label(ANIMATION_METHODS, e.anim)}` : '',
      needsAsset(script, t) ? `asset: ${label(ASSET_KINDS, assetKind(script, t))}, ${label(ASSET_STATUSES, e.status)}${e.file ? `, file ${e.file}` : ''}` : '',
      scenes.length ? `scenes: ${scenes.join(', ')}` : 'not highlighted in any scene',
      s.data.kitsu?.assets[t.id] ? 'sent to Kitsu' : '',
    ].filter(Boolean);
    out.push(`- ${t.name} — ${facts.join(' · ')}`);
  }
  out.push('', '## Scenes with decisions');
  let any = false;
  for (const sc of script.scenes) {
    const methods = sceneMethods(s.data, sc);
    const own = sceneSlot(s, sc).entry;
    if (!own && !sceneTags(script, sc).length) continue;
    any = true;
    out.push(`- ${sc.number}. ${sc.heading}: ${methods.map((m) => label(SCENE_METHODS, m)).join(', ') || 'method not set'}${needsAdr(script, sc) ? ' · ADR' : ''}`);
  }
  if (!any) out.push('(none yet)');
  if (s.data.review.length) {
    out.push('', '## Needs review in RJJ Draft');
    for (const r of s.data.review) out.push(`- ${r.kind === 'tag' ? tagLine(script, r.ref) : 'scene decisions'} — ${r.heading}: ${r.detail}`);
  }
  return out.join('\n');
}

export const REPORTS = ['vfx', 'assets', 'sound', 'capture'] as const;
export async function report(project: Project, name: string, which: (typeof REPORTS)[number]): Promise<string> {
  const { s } = await load(project, name);
  const script = scriptOf(s);
  const make = { vfx: vfxBreakdownReport, assets: assetListReport, sound: soundSpottingReport, capture: captureReport }[which];
  return table(make(script));
}

export async function suggest(project: Project, name: string, which?: string): Promise<string> {
  const { s } = await load(project, name);
  const script = scriptOf(s);
  const cast = new Set(script.scenes.flatMap((sc) => sc.speakers));
  const scenes = which ? [script.scenes[findSceneNamed(s, which).index]] : script.scenes;
  const out: string[] = [];
  for (const sc of scenes) {
    const list = suggestionsFor(script, sc, cast);
    if (!list.length) continue;
    out.push(`Scene ${sc.number}. ${sc.heading}`);
    for (const x of list) {
      const cat = script.categories.find((c) => c.id === x.category)?.name ?? x.category;
      out.push(`- "${x.text}" → ${cat}${x.method ? `, ${label(ELEMENT_METHODS, x.method)}` : ''} (${x.why})`);
    }
  }
  return out.length ? ['Possible elements, not tagged yet (tag them with tag_element):', ...out].join('\n') : 'Nothing new to suggest.';
}

// ── Changing the script text ───────────────────────────────────────────────

function checkVersion(s: LoadedScript, version: string) {
  if (version.trim() !== s.version) throw new Error(`The script has changed since you read it (now version ${s.version}). Read the scene again, then redo the edit on the new text.`);
}

function checkSceneText(text: string): void {
  const first = text.replace(/\r\n?/g, '\n').trim().split('\n')[0] ?? '';
  if (headingOfLine(first) === null) throw new Error('The scene must start with its heading (INT./EXT./EST./I/E. …, or a line starting with "." to force one).');
  if (/\/\*\s*OpenDraft plugin data/.test(text)) throw new Error('Leave the plugin data block out of scene text; it is kept for you.');
}

export async function replaceScene(project: Project, name: string, which: string, text: string, version: string): Promise<string> {
  const { full, s } = await load(project, name);
  checkVersion(s, version);
  checkSceneText(text);
  const sc = findSceneNamed(s, which);
  const body = editBody(s, { replace: sc.index }, text);
  const msg = await save(project, full, s, s.data, body);
  const after = readScriptText(await project.read(full));
  return `${msg || 'No change.'} Scene ${sc.number} replaced; the script now has ${after.scenes.length} scenes (version ${after.version}). Tags whose words changed will show in RJJ Draft's Needs review list.`;
}

export async function insertScene(project: Project, name: string, after: string, text: string, version: string): Promise<string> {
  const { full, s } = await load(project, name);
  checkVersion(s, version);
  checkSceneText(text);
  const index = after.trim() === '0' ? -1 : findSceneNamed(s, after).index;
  const body = editBody(s, { insertAfter: index }, text);
  const msg = await save(project, full, s, s.data, body);
  const done = readScriptText(await project.read(full));
  return `${msg} New scene added ${index < 0 ? 'before the first scene' : `after scene ${s.scenes[index].number}`}; the script now has ${done.scenes.length} scenes (version ${done.version}).`;
}

// ── Changing the breakdown ─────────────────────────────────────────────────

export async function setProduction(project: Project, name: string, type: 'live' | 'full-cg'): Promise<string> {
  const { full, s } = await load(project, name);
  const data = structuredClone(s.data);
  data.production = type;
  const msg = await save(project, full, s, data);
  return `${msg || 'Already set.'} This film is now ${type === 'full-cg' ? 'Full CG: every scene reads as Full CG and every 3D Asset as a CG model unless set otherwise' : 'live action'}.`;
}

export async function setScene(project: Project, name: string, which: string, change: { methods?: SceneMethod[]; adr?: boolean | null }): Promise<string> {
  const { full, s } = await load(project, name);
  const sc = findSceneNamed(s, which);
  const data = structuredClone(s.data);
  const { key, entry } = sceneSlot(s, sc);
  const next = { methods: entry?.methods ?? [], adr: entry?.adr ?? null, ...(entry?.set ? { set: true as const } : {}), ref: sceneRefOf(s.scenes, sc) };
  if (change.methods) { next.methods = [...new Set(change.methods)]; Object.assign(next, { set: true }); }
  if (change.adr !== undefined) next.adr = change.adr;
  data.scenes[key] = next;
  const msg = await save(project, full, s, data);
  return `${msg || 'No change.'} Scene ${sc.number}: ${next.methods.map((m) => label(SCENE_METHODS, m)).join(', ') || 'no method'}; ADR ${next.adr === null ? 'as suggested' : next.adr ? 'needed' : 'not needed'}.`;
}

function tagByName(script: Script, name: string, category?: string) {
  const key = characterKey(name);
  const matches = script.tags.filter((t) => characterKey(t.name) === key && (!category || categoryNamed(script.categories, category)?.id === t.categoryId));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`More than one tag is named "${name}" (${matches.map((t) => tagLine(script, t.id)).join('; ')}); give its category.`);
  throw new Error(`No tag named "${name}"${category ? ` in ${category}` : ''}. Tag it first with tag_element.`);
}

export async function setElement(project: Project, name: string, element: string, category: string | undefined, change: {
  method?: ElementMethod | ''; animation?: AnimationMethod | ''; status?: AssetStatus; file?: string; asset_type?: AssetKind | '';
}): Promise<string> {
  const { full, s } = await load(project, name);
  const script = scriptOf(s);
  const tag = tagByName(script, element, category);
  const data = structuredClone(s.data);
  const e = { ...elementEntry(data, tag.id) };
  if (change.method !== undefined) e.method = change.method;
  if (change.animation !== undefined) e.anim = change.animation;
  if (change.status !== undefined) e.status = change.status;
  if (change.file !== undefined) e.file = change.file.trim();
  if (change.asset_type !== undefined) {
    if (change.asset_type) e.kind = change.asset_type;
    else delete e.kind;
  }
  data.elements[tag.id] = e;
  const msg = await save(project, full, s, data);
  return `${msg || 'No change.'} ${tagLine(script, tag.id)}: method ${e.method ? label(ELEMENT_METHODS, e.method) : 'default'}, animation ${e.anim ? label(ANIMATION_METHODS, e.anim) : 'none'}, status ${label(ASSET_STATUSES, e.status)}${e.file ? `, file ${e.file}` : ''}${e.kind ? `, asset type ${label(ASSET_KINDS, e.kind)}` : ''}.`;
}

/**
 * Tags words in a scene, as highlighting them in RJJ Draft would: joins the
 * tag with that name and category, or adds a new one, which RJJ Draft takes
 * on (and highlights) when it next opens or reloads the file.
 */
export async function tagElement(project: Project, name: string, which: string, words: string, category: string, opts: { name?: string; occurrence?: number; notes?: string }): Promise<string> {
  const { full, s } = await load(project, name);
  const sc = findSceneNamed(s, which);
  const text = words.trim();
  if (!text) throw new Error('Give the words to tag, exactly as they appear in the scene.');
  if (text.length > 80) throw new Error('Tag a short name or phrase (80 characters at most).');
  // Matches are counted from the heading down, as RJJ Draft counts them,
  // but `occurrence` counts in the scene's text below the heading: a word in
  // the heading ("ANIL'S CAR") is rarely the one meant.
  const all = sceneWords(s, sc);
  const headingEnd = all.indexOf('\n') < 0 ? all.length : all.indexOf('\n');
  const inHeading = wordMatches(all.slice(0, headingEnd), text).length;
  const hits = wordMatches(all, text).filter((at) => at > headingEnd);
  if (!hits.length) throw new Error(`"${text}" is not in scene ${sc.number} below its heading as whole words. Tag words exactly as the scene has them.`);
  const nth = inHeading + Math.max(0, Math.min((opts.occurrence ?? 1) - 1, hits.length - 1));
  const categories = categoriesFor(s.data);
  const catName = categoryNamed(categories, category)?.name ?? category.trim();
  if (!catName) throw new Error('Give a category, e.g. Props, Vehicles, Visual Effects, 3D Asset, Sound, Foley.');
  const tagName = (opts.name ?? text).trim();
  const data = structuredClone(s.data);
  const existing = Object.entries(data.tags).find(([, t]) => t.category.toLowerCase() === catName.toLowerCase() && characterKey(t.name) === characterKey(tagName));
  const id = existing?.[0] ?? `new-${randomUUID()}`;
  if (!existing) data.tags[id] = { name: tagName, category: catName, ...(opts.notes ? { notes: opts.notes } : {}), new: true };
  else if (opts.notes && !existing[1].notes) existing[1].notes = opts.notes;
  const ref = sceneRefOf(s.scenes, sc);
  const list = data.anchors[id] ?? [];
  const already = list.some((a) => a.scene.heading === ref.heading && a.scene.dup === ref.dup && a.text.toLowerCase() === text.toLowerCase() && a.n === nth);
  if (!already) list.push({ scene: ref, text, n: nth });
  data.anchors[id] = list;
  if (data.count === undefined) data.count = s.scenes.length;
  const msg = await save(project, full, s, data);
  const isNew = !existing && !categoryNamed(categoriesFor(s.data), catName);
  return [
    `${msg || 'Already tagged.'} "${text}" in scene ${sc.number} tagged as ${tagName} (${catName})${existing ? ', joining the existing tag' : ', a new tag'}${hits.length > 1 ? ` — match ${nth - inHeading + 1} of ${hits.length}` : ''}.`,
    isNew ? `"${catName}" is not one of RJJ Draft's categories yet; it will be added.` : '',
    'RJJ Draft highlights it when it next opens or reloads the file.',
  ].filter(Boolean).join(' ');
}

/** Lists for the agent: what each setting can be. */
export function vocabulary(): string {
  const list = (title: string, items: ReadonlyArray<{ id: string; label: string }>) => `${title}: ${items.map((i) => `${i.id} (${i.label})`).join(', ')}`;
  return [
    list('Scene methods', SCENE_METHODS), list('Element methods', ELEMENT_METHODS), list('Animation', ANIMATION_METHODS),
    list('Asset status', ASSET_STATUSES), list('Asset type', ASSET_KINDS),
    `Tag categories: ${categoriesFor({ tags: {} } as unknown as BreakdownData).map((c) => c.name).join(', ')} — or any new name.`,
  ].join('\n');
}

export type { ReportScene };
