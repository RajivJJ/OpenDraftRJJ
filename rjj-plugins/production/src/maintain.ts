/**
 * Runs in the background while a script is open, whether or not the panel
 * is: keeps the breakdown attached to the script across reloads of a file
 * another program rewrote (see anchors.ts).
 *
 * Each time the document settles:
 *  - with highlights in it, records where each tag's highlights are;
 *  - with none at all, but highlights recorded — a plain-text file was just
 *    read back — puts them back where their words still are, and lists the
 *    rest for review;
 *  - moves scene decisions to the scenes' current keys, listing any whose
 *    scene is gone.
 */
import type { Editor } from '@tiptap/core';
import { useEditorStore } from '@core/stores/editorStore';
import { pluginRegistry } from '@core/plugins/registry';
import { mirrorTags, PLUGIN_ID, readData, sceneKey } from './model';
import { collectAnchors, countAnchors, mergeReview, planRestore, reconcileScenes, tagReview } from './anchors';
import { adoptNewTags, readScript, restoreHighlights, writeData } from './script';

export function maintain(editor: Editor): void {
  if (editor.isDestroyed || !editor.isEditable) return;
  let json = editor.getJSON();
  const script = readScript(json);
  const data = structuredClone(script.data);
  // Tags Hermes or Claude added to the file become the script's own first.
  const adopted = adoptNewTags(data);
  const liveTags = new Set(useEditorStore.getState().tags.map((t) => t.id));
  let found = collectAnchors(json, script.scenes);
  const added = [];

  if (adopted.length && countAnchors(found) > 0) {
    // The rest of the highlights are in place; put back only the new tags'.
    const only = { ...data, anchors: Object.fromEntries(adopted.filter((id) => data.anchors[id]).map((id) => [id, data.anchors[id]])) };
    const plan = planRestore(script.scenes, only, new Set(adopted));
    const missed = restoreHighlights(editor, script.scenes, plan.targets);
    added.push(...plan.review, ...missed.map((m) => tagReview(m.tagId, m.scene.heading.toUpperCase(), m.text)));
    json = editor.getJSON();
    found = collectAnchors(json, script.scenes);
  }

  if (countAnchors(found) === 0 && Object.keys(data.anchors).some((id) => liveTags.has(id))) {
    // Read back from a file that holds no highlights: put them back.
    const plan = planRestore(script.scenes, data, liveTags);
    const missed = restoreHighlights(editor, script.scenes, plan.targets);
    added.push(...plan.review, ...missed.map((m) => tagReview(m.tagId, m.scene.heading.toUpperCase(), m.text)));
    // What could not be put back is on the review list now; it is not
    // retried on every edit. The rest is recorded afresh next time round.
    data.anchors = {};
    const back = collectAnchors(editor.getJSON(), script.scenes);
    for (const [id, list] of back) if (liveTags.has(id)) data.anchors[id] = list;
  } else {
    data.anchors = {};
    for (const [id, list] of found) if (liveTags.has(id)) data.anchors[id] = list;
  }

  const scenes = reconcileScenes(script.scenes, data);
  data.scenes = scenes.scenes;
  added.push(...scenes.review);
  data.review = mergeReview(data.review, added, liveTags, new Set(Object.keys(data.scenes)));
  // Decisions for a scene that is on the review list keep their old key;
  // the rest now sit under the scenes' own keys.
  for (const key of Object.keys(data.scenes)) {
    if (!script.scenes.some((s) => sceneKey(s) === key) && !data.review.some((r) => r.kind === 'scene' && r.ref === key)) delete data.scenes[key];
  }
  data.count = script.scenes.length;
  const store = useEditorStore.getState();
  data.tags = mirrorTags(store.tags, store.tagCategories);
  writeData(data);
}

/**
 * Starts watching. Checks about once a second for a document that changed
 * and then held still — whether by typing, or by core reading the file back
 * (which may not announce itself as an edit). Returns the stop function.
 */
export function startMaintaining(currentEditor: () => Editor | null): () => void {
  let lastDoc: unknown = null;
  let lastTags: unknown = null;
  let pending = false;
  const tick = () => {
    const editor = currentEditor();
    if (!editor || editor.isDestroyed) { lastDoc = null; return; }
    const doc = editor.state.doc;
    const tags = useEditorStore.getState().tags;
    if (doc === lastDoc && tags === lastTags) {
      if (pending) {
        pending = false;
        try { maintain(editor); } catch (err) { console.warn('[rjj-production] could not keep the breakdown in step', err); }
        lastDoc = editor.state.doc;
      }
      return;
    }
    lastDoc = doc;
    lastTags = tags;
    pending = true;
  };
  const timer = window.setInterval(tick, 900);
  return () => window.clearInterval(timer);
}

/** The plugin's data as stored, for the panel. */
export const storedData = () => readData(pluginRegistry.getDocumentData(PLUGIN_ID));
