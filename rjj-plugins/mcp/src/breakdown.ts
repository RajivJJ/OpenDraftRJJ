/**
 * The breakdown as the file holds it, turned into the same `Script` the
 * RJJ Draft panel and reports use, so this server answers with the panel's
 * own rules: which scenes are VFX, which elements need a 3D asset, what the
 * capture list holds.
 *
 * In RJJ Draft a scene knows its tags from the highlights in the text. A
 * .fountain file has no highlights, so here they come from the anchors the
 * app records: each highlight's scene and words.
 */
import { DEFAULT_TAG_CATEGORIES, type TagCategory, type TagItem } from '@core/stores/editorStore';
import type { ReportScene } from '@core/utils/scriptReports';
import {
  EXTRA_CATEGORIES, categoryNamed, sceneKey, type BreakdownData, type SceneEntry, type Script,
} from '../../production/src/model';
import { findScene, sceneRefOf, wordMatches } from '../../production/src/anchors';
import type { LoadedScript } from './fountain';

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Core's categories, this plugin's extras, and any other the file names. */
export function categoriesFor(data: BreakdownData): TagCategory[] {
  const out: TagCategory[] = [...DEFAULT_TAG_CATEGORIES];
  for (const c of EXTRA_CATEGORIES) if (!categoryNamed(out, c.name)) out.push({ id: `x-${slug(c.name)}`, name: c.name, color: c.color } as TagCategory);
  for (const t of Object.values(data.tags)) {
    if (!categoryNamed(out, t.category)) out.push({ id: `x-${slug(t.category)}`, name: t.category, color: '#8d99ae' } as TagCategory);
  }
  return out;
}

export function tagsFor(data: BreakdownData, categories: TagCategory[]): TagItem[] {
  return Object.entries(data.tags).map(([id, t]) => ({
    id, categoryId: categoryNamed(categories, t.category)?.id ?? `x-${slug(t.category)}`,
    name: t.name, text: t.name, notes: t.notes ?? '', sceneId: null, elementType: 'action', createdAt: '',
  }));
}

/** The file's breakdown as a Script: scenes carry the tags anchored in them. */
export function scriptOf(s: LoadedScript): Script {
  const categories = categoriesFor(s.data);
  const tags = tagsFor(s.data, categories);
  const scenes: ReportScene[] = s.scenes.map((sc) => ({ ...sc, tagIds: new Set<string>() }));
  for (const [tagId, anchors] of Object.entries(s.data.anchors)) {
    if (!s.data.tags[tagId]) continue;
    for (const a of anchors) findScene(scenes, a.scene, s.data.count)?.tagIds.add(tagId);
  }
  return { scenes, tags, categories, data: s.data };
}

/**
 * The scene's stored decisions, and the key they are under. RJJ Draft keys
 * scenes by ids the file never sees, so an entry is found by where it says
 * its scene is; a new one is keyed by number and RJJ Draft moves it to its
 * own key when it opens the file.
 */
export function sceneSlot(s: LoadedScript, scene: ReportScene): { key: string; entry: SceneEntry | undefined } {
  for (const [key, entry] of Object.entries(s.data.scenes)) {
    if (key === sceneKey(scene)) return { key, entry };
    if (entry.ref && findScene(s.scenes, entry.ref, s.data.count)?.index === scene.index) return { key, entry };
  }
  return { key: sceneKey(scene), entry: undefined };
}

/** A scene by its printed number ("12", "12A"), or failing that its heading. */
export function findSceneNamed(s: LoadedScript, which: string): ReportScene {
  const want = which.trim();
  const byNumber = s.scenes.find((sc) => sc.number === want) ?? s.scenes.find((sc) => sc.number.toUpperCase() === want.toUpperCase());
  if (byNumber) return byNumber;
  const up = want.toUpperCase().replace(/\s+/g, ' ');
  const byHeading = s.scenes.filter((sc) => sc.heading.toUpperCase().replace(/\s+/g, ' ') === up);
  if (byHeading.length === 1) return byHeading[0];
  if (byHeading.length > 1) throw new Error(`More than one scene is headed "${which}"; use its scene number.`);
  throw new Error(`No scene ${JSON.stringify(which)}. The script has ${s.scenes.length} scenes, numbered ${s.scenes[0]?.number ?? '—'} to ${s.scenes.at(-1)?.number ?? '—'}.`);
}

/**
 * The scene's text, heading included, for finding words in it — RJJ Draft
 * counts a highlight's matches from the heading down, the same way.
 */
export function sceneWords(s: LoadedScript, scene: ReportScene): string {
  if (!s.spans) return `${scene.heading}\n${scene.action}`;
  const span = s.spans[scene.index];
  return s.lines.slice(span.start, span.end).join('\n');
}

export { sceneRefOf, wordMatches };
