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
import { categoryNamed, PLUGIN_ID, readData, compactData, type BreakdownData, type Script } from './model';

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

export function writeData(data: BreakdownData): void {
  const compact = compactData(data);
  const empty = !Object.keys(compact.scenes).length && !Object.keys(compact.elements).length;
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
 * Where `needle` first appears in the scene's text, as document positions,
 * any case. Walks text nodes so hard breaks and marks do not throw the
 * offsets off. Searches every textblock, dual dialogue's columns included.
 */
export function findInScene(doc: PMNode, scene: ReportScene, next: ReportScene | undefined, needle: string): { from: number; to: number } | null {
  const positions = childPositions(doc);
  const start = positions[scene.nodeIndex];
  const end = next ? positions[next.nodeIndex] : doc.content.size;
  if (start === undefined) return null;
  const want = needle.toLowerCase();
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
    const at = matchWord(text.toLowerCase(), want);
    if (at >= 0) hit = { from: map[at], to: map[at + want.length - 1] + 1 };
    return false;
  });
  return hit;
}

/** First whole-word match, so "ship" does not tag the middle of "relationship". */
function matchWord(text: string, word: string): number {
  let from = 0;
  for (;;) {
    const at = text.indexOf(word, from);
    if (at < 0) return -1;
    const before = at === 0 ? '' : text[at - 1];
    const after = text[at + word.length] ?? '';
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return at;
    from = at + 1;
  }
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
