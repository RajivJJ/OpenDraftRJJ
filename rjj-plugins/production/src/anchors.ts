/**
 * Keeping the breakdown attached to the script when the file is rewritten
 * outside RJJ Draft.
 *
 * A .fountain file holds no tag highlights and no scene ids, so a reload
 * after another program (Hermes, a text editor) changed the file brings the
 * script back with both gone. This plugin's own data does come back — core
 * keeps it in the file's boneyard, and in the library if the file lost it —
 * so we record there, while the highlights exist, where each one sat:
 * the scene by its heading, the words, and which match of those words.
 * After a reload we put the highlights back where the words still are, and
 * list what could not be found for the writer to review.
 *
 * Pure functions over the document's JSON and the scene list; the editor is
 * touched only in script.ts.
 */
import type { JSONContent } from '@tiptap/core';
import type { ReportScene } from '@core/utils/scriptReports';
import type { Anchor, BreakdownData, ReviewItem, SceneEntry, SceneRef } from './model';
import { SCENE_METHODS, sceneKey } from './model';

export const normHeading = (h: string) => h.replace(/\s+/g, ' ').trim().toUpperCase();

export function sceneRefOf(scenes: ReportScene[], scene: ReportScene): SceneRef {
  const heading = normHeading(scene.heading);
  let dup = 0;
  for (const s of scenes) {
    if (s.index >= scene.index) break;
    if (normHeading(s.heading) === heading) dup++;
  }
  return { heading, dup, index: scene.index };
}

/**
 * The scene a stored reference points at now: the same heading (and, among
 * repeated headings, the same one of them); failing that, when the script
 * still has as many scenes as before, the scene in the same place — a
 * renamed heading.
 */
export function findScene(scenes: ReportScene[], ref: SceneRef, previousCount: number | undefined): ReportScene | null {
  const same = scenes.filter((s) => normHeading(s.heading) === ref.heading);
  if (same.length === 1) return same[0];
  if (same.length > 1) return same[ref.dup] ?? null;
  if (previousCount === scenes.length) return scenes[ref.index] ?? null;
  return null;
}

/** Whole-word matches of `word` in `text`, any case, as start offsets. */
export function wordMatches(text: string, word: string): number[] {
  const hay = text.toLowerCase();
  const needle = word.toLowerCase();
  const out: number[] = [];
  if (!needle) return out;
  for (let from = 0; ;) {
    const at = hay.indexOf(needle, from);
    if (at < 0) return out;
    const before = at === 0 ? '' : hay[at - 1];
    const after = hay[at + needle.length] ?? '';
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) out.push(at);
    from = at + 1;
  }
}

interface Run { tagId: string; start: number; text: string }

/** A textblock's text, and each tag highlight in it as one run (adjacent pieces joined). */
function textblockRuns(node: JSONContent): { text: string; runs: Run[] } {
  let text = '';
  const runs: Run[] = [];
  const open = new Map<string, Run>();
  for (const child of node.content ?? []) {
    if (child.type !== 'text' || !child.text) {
      open.clear();
      continue;
    }
    const ids = new Set((child.marks ?? []).filter((m) => m.type === 'productionTag' && m.attrs?.tagId).map((m) => String(m.attrs!.tagId)));
    for (const id of [...open.keys()]) if (!ids.has(id)) open.delete(id);
    for (const id of ids) {
      const run = open.get(id);
      if (run) run.text += child.text;
      else {
        const fresh = { tagId: id, start: text.length, text: child.text };
        runs.push(fresh);
        open.set(id, fresh);
      }
    }
    text += child.text;
  }
  return { text, runs };
}

/** Every textblock under a node, in document order. */
function textblocks(node: JSONContent, out: JSONContent[] = []): JSONContent[] {
  const kids = node.content ?? [];
  if (kids.length && kids.every((k) => k.type === 'text' || k.type === 'hardBreak' || !k.content)) out.push(node);
  else for (const k of kids) textblocks(k, out);
  return out;
}

/**
 * Where every tag is highlighted now. `n` counts whole-word matches of the
 * words earlier in the scene, the same way script.ts counts them when it
 * puts a highlight back.
 */
export function collectAnchors(doc: JSONContent, scenes: ReportScene[]): Map<string, Anchor[]> {
  const out = new Map<string, Anchor[]>();
  const top = doc.content ?? [];
  scenes.forEach((scene, i) => {
    const end = scenes[i + 1]?.nodeIndex ?? top.length;
    const ref = sceneRefOf(scenes, scene);
    const before: string[] = [];
    for (let k = scene.nodeIndex; k < end; k++) {
      for (const block of textblocks(top[k] ?? {})) {
        const { text, runs } = textblockRuns(block);
        for (const run of runs) {
          const words = run.text.trim();
          if (!words) continue;
          const lead = run.text.length - run.text.trimStart().length;
          const at = run.start + lead;
          const n = before.reduce((c, t) => c + wordMatches(t, words).length, 0) + wordMatches(text, words).filter((m) => m < at).length;
          const list = out.get(run.tagId) ?? [];
          list.push({ scene: ref, text: words, n });
          out.set(run.tagId, list);
        }
        before.push(text);
      }
    }
  });
  return out;
}

export const countAnchors = (m: Map<string, Anchor[]>) => [...m.values()].reduce((n, l) => n + l.length, 0);

export interface RestoreTarget { tagId: string; scene: ReportScene; text: string; n: number }

const reviewId = (kind: string, ref: string, heading: string, detail: string) => `${kind}|${ref}|${heading}|${detail}`;

export function tagReview(tagId: string, heading: string, text: string): ReviewItem {
  return { id: reviewId('tag', tagId, heading, text), kind: 'tag', ref: tagId, heading, detail: text };
}

/** Each stored highlight of a tag that still exists, with the scene it belongs in now — or a review item when the scene is gone. */
export function planRestore(scenes: ReportScene[], data: BreakdownData, liveTags: ReadonlySet<string>): { targets: RestoreTarget[]; review: ReviewItem[] } {
  const targets: RestoreTarget[] = [];
  const review: ReviewItem[] = [];
  for (const [tagId, anchors] of Object.entries(data.anchors)) {
    if (!liveTags.has(tagId)) continue;
    for (const a of anchors) {
      const scene = findScene(scenes, a.scene, data.count);
      if (scene) targets.push({ tagId, scene, text: a.text, n: a.n });
      else review.push(tagReview(tagId, a.scene.heading, a.text));
    }
  }
  return { targets, review };
}

const describeScene = (e: SceneEntry) =>
  [...e.methods.map((m) => SCENE_METHODS.find((x) => x.id === m)?.label ?? m), ...(e.adr === null ? [] : [e.adr ? 'ADR needed' : 'No ADR'])].join(', ');

/**
 * Scene decisions moved to the keys the scenes have now, each stamped with
 * where its scene is. A decision whose scene cannot be found stays under its
 * old key and goes on the review list.
 */
export function reconcileScenes(scenes: ReportScene[], data: BreakdownData): { scenes: Record<string, SceneEntry>; review: ReviewItem[] } {
  const current = new Map(scenes.map((s) => [sceneKey(s), s]));
  const out: Record<string, SceneEntry> = {};
  const review: ReviewItem[] = [];
  const pending: Array<[string, SceneEntry]> = [];
  for (const [key, entry] of Object.entries(data.scenes)) {
    const scene = current.get(key);
    if (scene) out[key] = { ...entry, ref: sceneRefOf(scenes, scene) };
    else pending.push([key, entry]);
  }
  for (const [key, entry] of pending) {
    const scene = entry.ref ? findScene(scenes, entry.ref, data.count) : null;
    const target = scene ? sceneKey(scene) : null;
    if (scene && target && !out[target]) out[target] = { ...entry, ref: sceneRefOf(scenes, scene) };
    else {
      out[key] = entry;
      review.push({ id: reviewId('scene', key, entry.ref?.heading ?? '', describeScene(entry)), kind: 'scene', ref: key, heading: entry.ref?.heading ?? '', detail: describeScene(entry) });
    }
  }
  return { scenes: out, review };
}

/** Review items added once, in order; items for tags that no longer exist dropped. */
export function mergeReview(existing: ReviewItem[], added: ReviewItem[], liveTags: ReadonlySet<string>, sceneKeys: ReadonlySet<string>): ReviewItem[] {
  const seen = new Set<string>();
  const out: ReviewItem[] = [];
  for (const r of [...existing, ...added]) {
    if (seen.has(r.id)) continue;
    if (r.kind === 'tag' && !liveTags.has(r.ref)) continue;
    if (r.kind === 'scene' && !sceneKeys.has(r.ref)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}
