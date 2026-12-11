/**
 * Everything that touches the open script: reading its scenes, finding words
 * in a scene, tagging them with OpenDraft's own Production Tags, and moving
 * the page to a scene the way core's scene navigator does.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { useEditorStore } from '@core/stores/editorStore';
import { collectReportScenes, type ReportScene } from '@core/utils/scriptReports';
import { activeTimingOptions } from '@core/utils/scriptTiming';
import { pluginRegistry } from '@core/plugins/registry';
import { categoryNamed, EXTRA_CATEGORIES, moveTag, PLUGIN_ID, readData, compactData, isEmptyData, type BreakdownData, type Script } from './model';
import { wordMatches, type RestoreTarget } from './anchors';

/** The script as the panel and reports see it, read from a document's JSON. */
export function readScript(docJson: Parameters<typeof collectReportScenes>[0]): Script {
  const s = useEditorStore.getState();
  return {
    scenes: collectReportScenes(docJson, activeTimingOptions(s.pageLayout)),
    tags: s.tags,
    categories: s.tagCategories,
    data: readData(pluginRegistry.getDocumentData(PLUGIN_ID)),
  };
}

/**
 * Saves the plugin's data in the script — only when it changed, since every
 * write marks the script as edited. A live-action script with no decisions,
 * tags or review items carries nothing.
 */
export function writeData(data: BreakdownData): void {
  const compact = compactData(data);
  const empty = isEmptyData(compact);
  const stored = pluginRegistry.getDocumentData(PLUGIN_ID);
  if (empty ? stored === undefined : JSON.stringify(stored) === JSON.stringify(compact)) return;
  pluginRegistry.setDocumentData(PLUGIN_ID, empty ? undefined : compact);
}

/** Top-level position of each child, so a scene's nodeIndex maps to the document. */
function childPositions(doc: PMNode): number[] {
  const out: number[] = [];
  doc.forEach((_node, offset) => out.push(offset));
  return out;
}

/** The scene the cursor is in: the last scene heading at or before it. */
export function sceneAtCursor(editor: Editor, scenes: ReportScene[]): ReportScene | null {
  const index = editor.state.selection.$from.index(0);
  let found: ReportScene | null = null;
  for (const s of scenes) {
    if (s.nodeIndex <= index) found = s;
    else break;
  }
  return found;
}

/**
 * Where `needle` appears in the scene's text — the `nth` whole-word match,
 * any case — as document positions. Walks text nodes so hard breaks and
 * marks do not throw the offsets off. Searches every textblock in document
 * order, dual dialogue's columns included, counting as anchors.ts does.
 */
export function findInScene(doc: PMNode, scene: ReportScene, next: ReportScene | undefined, needle: string, nth = 0): { from: number; to: number } | null {
  const positions = childPositions(doc);
  const start = positions[scene.nodeIndex];
  const end = next ? positions[next.nodeIndex] : doc.content.size;
  if (start === undefined) return null;
  let left = nth;
  let hit: { from: number; to: number } | null = null;
  doc.nodesBetween(start, end, (node, pos) => {
    if (hit) return false;
    if (!node.isTextblock) return true;
    let text = '';
    const map: number[] = [];
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i++) map.push(pos + 1 + offset + i);
        text += child.text;
      }
    });
    // Whole words only, so "ship" never tags the middle of "relationship".
    const matches = wordMatches(text, needle);
    if (left < matches.length) {
      const at = matches[left];
      hit = { from: map[at], to: map[at + needle.length - 1] + 1 };
    } else left -= matches.length;
    return false;
  });
  return hit;
}

/**
 * Tag the words with a Production Tag, as the Tags panel does: one entity per
 * name and category, reused when it already exists, so the same mech tagged
 * in six scenes is one asset.
 */
export function tagWords(editor: Editor, range: { from: number; to: number }, categoryRef: string, sceneIndex: number): string | null {
  const store = useEditorStore.getState();
  const category = store.tagCategories.find((c) => c.id === categoryRef) ?? categoryNamed(store.tagCategories, categoryRef);
  const markType = editor.schema.marks.productionTag;
  if (!category || !markType) return null;
  const text = editor.state.doc.textBetween(range.from, range.to, ' ').slice(0, 80);
  const existing = store.tags.find((t) => t.categoryId === category.id && (t.name || t.text).trim().toUpperCase() === text.trim().toUpperCase());
  const elementType = editor.state.doc.resolve(range.from).parent.type.name;
  const tagId = existing?.id ?? store.addTag({ categoryId: category.id, text, name: text, notes: '', sceneId: `scene-${sceneIndex}`, elementType });
  try {
    const tr = editor.state.tr.addMark(range.from, range.to, markType.create({ tagId, categoryId: category.id, color: category.color }));
    editor.view.dispatch(tr);
    editor.emit('update', { editor, transaction: tr });
  } catch {
    if (!existing) store.deleteTag(tagId);
    return null;
  }
  return tagId;
}

/** A colour for a category another program named that the script does not have yet. */
const NEW_CATEGORY_COLOR = '#8d99ae';

/**
 * Makes the tags another program wrote into the file (marked `new`) the
 * script's own: joins each to the tag with the same name and category, or
 * adds it, and moves its highlights and breakdown to that tag. Returns the
 * ids they have now, so their highlights can be put back.
 */
export function adoptNewTags(data: BreakdownData): string[] {
  const adopted: string[] = [];
  for (const [id, t] of Object.entries(data.tags)) {
    if (!t.new) continue;
    const store = useEditorStore.getState();
    if (store.tags.some((x) => x.id === id)) { delete t.new; continue; }
    let category = categoryNamed(store.tagCategories, t.category);
    if (!category) {
      const extra = EXTRA_CATEGORIES.find((c) => c.name.toLowerCase() === t.category.toLowerCase());
      const catId = store.addTagCategory(extra?.name ?? t.category, extra?.color ?? NEW_CATEGORY_COLOR);
      category = useEditorStore.getState().tagCategories.find((c) => c.id === catId);
      if (!category) continue;
    }
    const name = t.name.trim();
    const existing = useEditorStore.getState().tags.find((x) => x.categoryId === category.id && (x.name || x.text).trim().toUpperCase() === name.toUpperCase());
    const tagId = existing?.id ?? store.addTag({ categoryId: category.id, text: name, name, notes: t.notes ?? '', sceneId: null, elementType: 'action' });
    moveTag(data, id, tagId);
    adopted.push(tagId);
  }
  return adopted;
}

/** Adds the plugin's extra categories the script does not have yet. */
export function addCategories(names: ReadonlyArray<{ name: string; color: string }>): void {
  const store = useEditorStore.getState();
  for (const c of names) if (!categoryNamed(store.tagCategories, c.name)) store.addTagCategory(c.name, c.color);
}

function scrollingAncestor(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/** Puts the cursor on the scene heading and brings it into view (see PLUGIN_DEVELOPMENT §6). */
export function goToScene(editor: Editor, scene: ReportScene): void {
  const { view, state } = editor;
  const pos = childPositions(state.doc)[scene.nodeIndex];
  if (pos === undefined) return;
  const at = Math.min(pos + 1, state.doc.content.size);
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at)));
  (view.dom as HTMLElement).focus({ preventScroll: true });
  requestAnimationFrame(() => {
    const container = scrollingAncestor(view.dom as HTMLElement);
    if (!container) return;
    const box = container.getBoundingClientRect();
    // As core's scene navigator: an instant jump, the heading near the top.
    // A smooth scroll started this early can be cut short as the page settles.
    const top = container.scrollTop + (view.coordsAtPos(at).top - box.top) - 60;
    container.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  });
}

/**
 * Puts tag highlights back, in one step kept out of undo: the writer did not
 * make it, and undoing it would only take the tags away again. Returns the
 * targets whose words are no longer in their scene.
 */
export function restoreHighlights(editor: Editor, scenes: ReportScene[], targets: RestoreTarget[]): RestoreTarget[] {
  const store = useEditorStore.getState();
  const markType = editor.schema.marks.productionTag;
  if (!markType || !targets.length) return markType ? [] : targets;
  const { state } = editor;
  const tr = state.tr;
  const missed: RestoreTarget[] = [];
  for (const t of targets) {
    const tag = store.tags.find((x) => x.id === t.tagId);
    const range = tag ? findInScene(state.doc, t.scene, scenes[t.scene.index + 1], t.text, t.n) ?? findInScene(state.doc, t.scene, scenes[t.scene.index + 1], t.text) : null;
    if (!tag || !range) { missed.push(t); continue; }
    const color = store.tagCategories.find((c) => c.id === tag.categoryId)?.color ?? '#9370DB';
    tr.addMark(range.from, range.to, markType.create({ tagId: tag.id, categoryId: tag.categoryId, color }));
  }
  if (tr.docChanged || tr.steps.length) {
    tr.setMeta('addToHistory', false);
    editor.view.dispatch(tr);
    editor.emit('update', { editor, transaction: tr });
  }
  return missed;
}

/** Highlights the selected words with an existing tag — re-tagging after the words changed. */
export function tagSelectionWith(editor: Editor, tagId: string): boolean {
  const { from, to, empty } = editor.state.selection;
  const store = useEditorStore.getState();
  const tag = store.tags.find((x) => x.id === tagId);
  const markType = editor.schema.marks.productionTag;
  if (empty || !tag || !markType) return false;
  const color = store.tagCategories.find((c) => c.id === tag.categoryId)?.color ?? '#9370DB';
  const tr = editor.state.tr.addMark(from, to, markType.create({ tagId, categoryId: tag.categoryId, color }));
  editor.view.dispatch(tr);
  editor.emit('update', { editor, transaction: tr });
  return true;
}
