/**
 * What "Send to Kitsu" will do, worked out from the script and what the
 * production in Kitsu already holds. Pure: no network, so it is tested
 * directly and shown to the writer before anything is sent.
 *
 * Stage 1 sends sequences and assets. Shots come from previs, later.
 */
import type { JSONContent } from '@tiptap/core';
import type { ReportScene } from '@core/utils/scriptReports';
import type { TagItem } from '@core/stores/editorStore';
import {
  ANIMATION_METHODS, ASSET_KINDS, ASSET_STATUSES, ELEMENT_METHODS, assetKind, assetList,
  elementEntry, type AssetKind, type AssetStatus, type BreakdownData, type Script,
} from '../model';

// ── Sequences ───────────────────────────────────────────────────────────────

export interface SequencePlan {
  /** SQ010, SQ020 … */
  code: string;
  /** The section's title ("The Commute"), or the scene heading when there are no sections. */
  title: string;
  scenes: ReportScene[];
}

const sectionTitle = (node: JSONContent) => (node.content ?? []).map((c) => c.text ?? '').join('').trim();

/** "Sequence 1: The Commute" → "The Commute"; anything else as written. */
export const cleanTitle = (title: string) => title.replace(/^\s*(?:sequence|seq\.?|sq)\s*\d+[a-z]?\s*[:.\-–—]\s*/i, '').trim() || title.trim();

/**
 * The script's sequences: its outermost sections (# in Fountain), each with
 * the scenes under it — numbered SQ010, SQ020 … in order. A script with no
 * sections has one sequence per scene. Scenes before the first section join
 * the first sequence.
 */
export function sequencesOf(doc: JSONContent, scenes: ReportScene[]): SequencePlan[] {
  const top = doc.content ?? [];
  const sections: Array<{ at: number; title: string }> = [];
  let outer = Infinity;
  top.forEach((n) => { if (n.type === 'section') outer = Math.min(outer, Number(n.attrs?.level ?? 1)); });
  top.forEach((n, i) => {
    if (n.type === 'section' && Number(n.attrs?.level ?? 1) === outer) sections.push({ at: i, title: sectionTitle(n) });
  });
  const code = (i: number) => `SQ${String((i + 1) * 10).padStart(3, '0')}`;
  if (!sections.length) return scenes.map((s, i) => ({ code: code(i), title: s.heading, scenes: [s] }));
  const out = sections.map((s, i) => ({ code: code(i), title: cleanTitle(s.title), scenes: [] as ReportScene[] }));
  for (const scene of scenes) {
    let k = 0;
    sections.forEach((s, i) => { if (s.at < scene.nodeIndex) k = i; });
    out[k].scenes.push(scene);
  }
  return out;
}

// ── Assets ──────────────────────────────────────────────────────────────────

const prefixOf = (k: AssetKind) => ASSET_KINDS.find((x) => x.id === k)!.prefix;

/**
 * The asset's name in Kitsu: the type prefix and the tag's name in title
 * case, words joined by underscores — CHR_Anil, ENV_Server_City. A tag named
 * with a prefix already (CHR_Nexus) is used as it is.
 */
export function kitsuAssetName(name: string, kind: AssetKind): string {
  const raw = name.trim();
  if (/^(CHR|ENV|PRP|FX)_/i.test(raw)) return raw.replace(/\s+/g, '_');
  const words = raw.replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
  return `${prefixOf(kind)}_${words.join('_') || 'Unnamed'}`;
}

const label = <T extends { id: string; label: string }>(list: readonly T[], id: string) => list.find((x) => x.id === id)?.label ?? '';

export interface AssetPlan {
  tag: TagItem;
  name: string;
  kind: AssetKind;
  /** Kitsu asset type name: Character, Environment, Prop, FX. */
  kitsuType: string;
  description: string;
  status: AssetStatus;
  scenes: ReportScene[];
}

/** Each element built in 3D, as a Kitsu asset. */
export function assetsOf(script: Script, sequences: SequencePlan[]): AssetPlan[] {
  const seqOf = new Map<number, string>();
  for (const sq of sequences) for (const s of sq.scenes) seqOf.set(s.index, sq.code);
  return assetList(script).map(({ tag, entry, scenes }) => {
    const kind = assetKind(script, tag);
    const seqs = [...new Set(scenes.map((s) => seqOf.get(s.index)).filter(Boolean))];
    const parts = [
      tag.notes?.trim(),
      entry.method && `Method: ${label(ELEMENT_METHODS, entry.method)}`,
      entry.anim && `Animation: ${label(ANIMATION_METHODS, entry.anim)}`,
      entry.file.trim() && `File: ${entry.file.trim()}`,
      seqs.length && `In ${seqs.join(', ')} (scenes ${scenes.map((s) => s.number).join(', ')})`,
    ].filter(Boolean);
    return {
      tag, kind, name: kitsuAssetName(tag.name || tag.text, kind),
      kitsuType: ASSET_KINDS.find((k) => k.id === kind)!.kitsu,
      description: `${parts.join('. ')}${parts.length ? '.' : ''} From RJJ Draft.`,
      status: entry.status, scenes,
    };
  });
}

// ── Task statuses ───────────────────────────────────────────────────────────

/** Which Kitsu step each RJJ Draft build status points at, by the step's name. */
const STEP_PATTERNS: Record<Exclude<AssetStatus, 'not-started' | 'approved'>, RegExp> = {
  modelling: /model/i,
  texturing: /textur|shading|surfac/i,
  rigging: /rig/i,
  'look-dev': /look|shading|lighting/i,
};

export type StepState = 'todo' | 'wip' | 'done';

/**
 * Turns one build status into a state for each of the production's asset
 * steps, in order: steps before the current one done, the current one in
 * progress, the rest to do. "Rigging" with steps Modeling → Shading → Rigging
 * means Modeling done, Shading done, Rigging in progress. A status naming a
 * step the production does not have moves to the next step it does.
 */
export function stepStates(status: AssetStatus, steps: ReadonlyArray<{ id: string; name: string }>): Record<string, StepState> {
  const out: Record<string, StepState> = {};
  if (status === 'not-started' || status === 'approved') {
    for (const s of steps) out[s.id] = status === 'approved' ? 'done' : 'todo';
    return out;
  }
  const order = ASSET_STATUSES.map((s) => s.id).filter((s) => s !== 'not-started' && s !== 'approved') as Array<keyof typeof STEP_PATTERNS>;
  let current = -1;
  for (const st of order.slice(order.indexOf(status))) {
    const used = new Set<number>();
    // A step already claimed by an earlier status ("Shading" for texturing)
    // is not taken again by a later one (look-dev).
    for (const earlier of order.slice(0, order.indexOf(st))) {
      const i = steps.findIndex((x) => STEP_PATTERNS[earlier].test(x.name));
      if (i >= 0) used.add(i);
    }
    current = steps.findIndex((x, i) => !used.has(i) && STEP_PATTERNS[st].test(x.name));
    if (current >= 0) break;
  }
  if (current < 0) current = steps.length; // past every step it can name: all done
  steps.forEach((s, i) => { out[s.id] = i < current ? 'done' : i === current ? 'wip' : 'todo'; });
  return out;
}

// ── The whole send ──────────────────────────────────────────────────────────

/** What the production in Kitsu holds now, by name, as far as the plan needs. */
export interface KitsuSnapshot {
  assetTypes: Record<string, string>; // name → id
  assets: Array<{ id: string; name: string; typeId: string; description: string }>;
  sequences: Array<{ id: string; name: string; description: string }>;
}

export interface SendPlan {
  sequences: Array<SequencePlan & { action: 'create' | 'update' | 'same'; id?: string }>;
  assets: Array<AssetPlan & { action: 'create' | 'update' | 'same'; id?: string }>;
  /** Asset types the production lacks: those assets cannot be sent until it has them. */
  missingTypes: string[];
}

export function planSend(script: Script, doc: JSONContent, snap: KitsuSnapshot, known: { assets: Record<string, string>; sequences: Record<string, string> }): SendPlan {
  const sequences = sequencesOf(doc, script.scenes);
  const missingTypes = new Set<string>();
  const byId = new Map(snap.assets.map((a) => [a.id, a]));
  const byName = new Map(snap.assets.map((a) => [a.name.toLowerCase(), a]));
  const seqById = new Map(snap.sequences.map((s) => [s.id, s]));
  const seqByName = new Map(snap.sequences.map((s) => [s.name.toLowerCase(), s]));

  return {
    sequences: sequences.map((sq) => {
      const found = seqById.get(known.sequences[sq.code] ?? '') ?? seqByName.get(sq.code.toLowerCase());
      if (!found) return { ...sq, action: 'create' as const };
      return { ...sq, id: found.id, action: found.description === sq.title ? 'same' as const : 'update' as const };
    }),
    assets: assetsOf(script, sequences).flatMap((a): SendPlan['assets'] => {
      if (!snap.assetTypes[a.kitsuType]) { missingTypes.add(a.kitsuType); return []; }
      // Same asset as last time (even renamed since), or one already there by name.
      const found = byId.get(known.assets[a.tag.id] ?? '') ?? byName.get(a.name.toLowerCase());
      if (!found) return [{ ...a, action: 'create' as const }];
      const same = found.name === a.name && found.description === a.description;
      return [{ ...a, id: found.id, action: same ? 'same' as const : 'update' as const }];
    }),
    missingTypes: [...missingTypes],
  };
}

/**
 * Saves the type each sent asset went as. A guessed type can change when the
 * script does (a character renamed so it no longer matches its dialogue);
 * once in Kitsu, its type — and so its prefix — stays put unless the writer
 * changes it.
 */
export function rememberKinds(data: BreakdownData, p: Pick<SendPlan, 'assets'>): void {
  for (const a of p.assets) data.elements[a.tag.id] = { ...elementEntry(data, a.tag.id), kind: a.kind };
}
