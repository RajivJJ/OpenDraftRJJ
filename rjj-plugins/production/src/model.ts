/**
 * RJJ Production — the VFX layer of a script breakdown.
 *
 * Elements (props, vehicles, creatures, effects, sounds) are OpenDraft's own
 * Production Tags, so they print in its breakdown sheets and travel in FDX.
 * This plugin keeps only the decisions a script never states, in its
 * document data:
 *
 *   - how each scene is shot (location, stage, green screen, LED volume …)
 *   - whether its dialogue will need ADR
 *   - how each tagged element is achieved (practical, CG, simulation …)
 *   - for anything built in 3D, the asset's status and file
 *
 * Everything here is plain data and pure functions, so it is tested without
 * an editor. The panel and reports call into it.
 */
import type { ReportScene } from '@core/utils/scriptReports';
import type { TagCategory, TagItem } from '@core/stores/editorStore';
import type { ReportTable } from '@core/plugins/registry';
import { characterKey } from '@core/utils/nodeText';

export const PLUGIN_ID = 'rjj-production';

// ── Vocabulary ──────────────────────────────────────────────────────────────

export const SCENE_METHODS = [
  { id: 'location', label: 'Location' },
  { id: 'stage', label: 'Stage / set' },
  { id: 'green-screen', label: 'Green screen' },
  { id: 'blue-screen', label: 'Blue screen' },
  { id: 'led-volume', label: 'LED volume' },
  { id: 'set-extension', label: 'Set extension' },
  { id: 'full-cg', label: 'Full CG' },
] as const;
export type SceneMethod = (typeof SCENE_METHODS)[number]['id'];

/** Methods that put a scene in front of a screen or replace its background. */
const SCREEN_METHODS: ReadonlySet<string> = new Set(['green-screen', 'blue-screen', 'led-volume']);
const VFX_SCENE_METHODS: ReadonlySet<string> = new Set(['green-screen', 'blue-screen', 'led-volume', 'set-extension', 'full-cg']);

export const ELEMENT_METHODS = [
  { id: 'practical', label: 'Practical' },
  { id: 'cg', label: 'CG model' },
  { id: 'sim', label: 'FX simulation' },
  { id: 'digital-double', label: 'Digital double' },
  { id: 'matte', label: 'Matte painting' },
  { id: 'comp', label: 'Comp only' },
  { id: 'ai-gen', label: 'AI generated' },
] as const;
export type ElementMethod = (typeof ELEMENT_METHODS)[number]['id'];

/** Methods that need something built in 3D. */
export const ASSET_METHODS: ReadonlySet<string> = new Set(['cg', 'sim', 'digital-double']);

/** What kind of film this is. Full CG changes the defaults: every scene is CG, every 3D asset a CG model. */
export const PRODUCTION_TYPES = [
  { id: 'live', label: 'Live action' },
  { id: 'full-cg', label: 'Full CG' },
] as const;
export type ProductionType = (typeof PRODUCTION_TYPES)[number]['id'];

/** How an animated asset — usually a character — gets its performance. */
export const ANIMATION_METHODS = [
  { id: 'keyframe', label: 'Keyframe' },
  { id: 'video-mocap', label: 'Video mocap' },
  { id: 'suit-mocap', label: 'Mocap suit' },
  { id: 'facial', label: 'Facial capture' },
  { id: 'performance', label: 'Performance capture (body + face)' },
  { id: 'ai-anim', label: 'AI animation' },
] as const;
export type AnimationMethod = (typeof ANIMATION_METHODS)[number]['id'];
/** Methods that need a capture session with the performer. */
export const CAPTURE_METHODS: ReadonlySet<string> = new Set(['video-mocap', 'suit-mocap', 'facial', 'performance']);

/** Kitsu's asset types, with the prefix each asset name carries (CHR_Anil, ENV_Server_City). */
export const ASSET_KINDS = [
  { id: 'character', label: 'Character', prefix: 'CHR', kitsu: 'Character' },
  { id: 'environment', label: 'Environment', prefix: 'ENV', kitsu: 'Environment' },
  { id: 'prop', label: 'Prop', prefix: 'PRP', kitsu: 'Prop' },
  { id: 'fx', label: 'FX', prefix: 'FX', kitsu: 'FX' },
] as const;
export type AssetKind = (typeof ASSET_KINDS)[number]['id'];

export const ASSET_STATUSES = [
  { id: 'not-started', label: 'Not started' },
  { id: 'modelling', label: 'Modelling' },
  { id: 'texturing', label: 'Texturing' },
  { id: 'rigging', label: 'Rigging' },
  { id: 'look-dev', label: 'Look-dev' },
  { id: 'approved', label: 'Approved' },
] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number]['id'];

/**
 * Categories this plugin adds beside OpenDraft's built-in twenty, which
 * already include Visual Effects, Special Effects, Sound and Music.
 */
export const EXTRA_CATEGORIES = [
  { name: '3D Asset', color: '#00b4d8' },
  { name: 'Foley', color: '#c9a227' },
  { name: 'Ambience', color: '#a68a3d' },
] as const;

/** Categories whose elements are sound, for the spotting list. */
export const SOUND_CATEGORY_NAMES: ReadonlySet<string> = new Set(['sound', 'music', 'foley', 'ambience']);
/** Categories that suggest ADR when a scene has them (loud, or off-mic). */
const ADR_CATEGORY_IDS: ReadonlySet<string> = new Set(['stunts', 'special-effects', 'mechanical-fx', 'vehicles']);

// ── Stored data ─────────────────────────────────────────────────────────────

export interface SceneEntry {
  methods: SceneMethod[];
  /** null: follow the suggestion; true/false: the writer's own call. */
  adr: boolean | null;
  /**
   * The writer set this scene's methods themselves. Without it a full-CG
   * film's scene reads as Full CG; with it, exactly `methods` (even none).
   */
  set?: boolean;
  /** Where the scene was when last seen, to find it again after the file is rewritten outside. */
  ref?: SceneRef;
}

/**
 * A scene as a plain-text file can identify it: its heading, which of the
 * scenes with that heading it is, and its position. Fountain keeps none of
 * the heading ids the editor uses, so this is how a scene is found again.
 */
export interface SceneRef {
  heading: string;
  /** 0 for the first scene with this heading, 1 for the second … */
  dup: number;
  index: number;
}

/** Where one highlight of a tag sat: the scene, the words, and which match of them. */
export interface Anchor {
  scene: SceneRef;
  text: string;
  /** 0 for the first whole-word match of `text` in the scene, 1 for the next … */
  n: number;
}

/** Something that could not be found again after the file changed outside. */
export interface ReviewItem {
  id: string;
  kind: 'tag' | 'scene';
  /** The tag, for `tag`; the stored scene key, for `scene`. */
  ref: string;
  heading: string;
  /** The words, for a tag; the decisions, for a scene. */
  detail: string;
}

export interface ElementEntry {
  method: ElementMethod | '';
  /** For an animated asset: how it gets its performance. */
  anim: AnimationMethod | '';
  status: AssetStatus;
  /** Path or name of the asset's file (.usd, .abc, .blend, .hip …). */
  file: string;
  /** Kitsu asset type; '' means guess it (see guessKind). */
  kind?: AssetKind;
}

/** What has been sent to Kitsu, so a later send updates the same items instead of adding new ones. */
export interface KitsuLink {
  /** The production's name in Kitsu. */
  production: string;
  /** Tag id → Kitsu asset id. */
  assets: Record<string, string>;
  /** Sequence code (SQ010) → Kitsu sequence id. */
  sequences: Record<string, string>;
}

/**
 * A tag as the file shows it to other programs. RJJ Draft keeps its tags in
 * its library, which a .fountain file never sees; this copy lets Hermes or
 * Claude read the breakdown by name, and add tags of their own.
 */
export interface TagMirror {
  name: string;
  /** The category's name, as the Tags panel shows it ("Props", "3D Asset"). */
  category: string;
  notes?: string;
  /**
   * Written by another program: RJJ Draft has not seen this tag yet. On
   * opening, it makes the tag its own (or joins it to an existing tag with
   * the same name and category) and highlights its words.
   */
  new?: true;
}

export interface BreakdownData {
  v: 1;
  /** Keyed by {@link sceneKey}. */
  scenes: Record<string, SceneEntry>;
  /** Keyed by tag id — a tag is one entity, however many times it is marked. */
  elements: Record<string, ElementEntry>;
  /** Keyed by tag id: every place the tag is highlighted, so the highlights can be put back. */
  anchors: Record<string, Anchor[]>;
  review: ReviewItem[];
  /** How many scenes the script had when last seen; lets a renamed heading be matched by position. */
  count?: number;
  production: ProductionType;
  kitsu?: KitsuLink;
  /** Keyed by tag id: the script's tags by name, for other programs (see {@link TagMirror}). */
  tags: Record<string, TagMirror>;
}

export const emptyData = (): BreakdownData => ({ v: 1, scenes: {}, elements: {}, anchors: {}, review: [], production: 'live', tags: {} });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sceneMethodIds: ReadonlySet<string> = new Set(SCENE_METHODS.map((m) => m.id));
const elementMethodIds: ReadonlySet<string> = new Set(ELEMENT_METHODS.map((m) => m.id));
const statusIds: ReadonlySet<string> = new Set(ASSET_STATUSES.map((s) => s.id));
const animIds: ReadonlySet<string> = new Set(ANIMATION_METHODS.map((m) => m.id));
const kindIds: ReadonlySet<string> = new Set(ASSET_KINDS.map((k) => k.id));
const readIdMap = (v: unknown): Record<string, string> =>
  isObject(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};

/** Whatever the script holds under this plugin, made safe to use. Unknown values are dropped. */
export function readData(raw: unknown): BreakdownData {
  const out = emptyData();
  if (!isObject(raw)) return out;
  if (isObject(raw.scenes)) {
    for (const [key, value] of Object.entries(raw.scenes)) {
      if (!isObject(value)) continue;
      const methods = Array.isArray(value.methods)
        ? value.methods.filter((m): m is SceneMethod => typeof m === 'string' && sceneMethodIds.has(m))
        : [];
      const adr = value.adr === true || value.adr === false ? value.adr : null;
      const ref = readRef(value.ref);
      out.scenes[key] = { methods, adr, ...(value.set === true ? { set: true } : {}), ...(ref ? { ref } : {}) };
    }
  }
  if (isObject(raw.anchors)) {
    for (const [tagId, list] of Object.entries(raw.anchors)) {
      if (!Array.isArray(list)) continue;
      const anchors = list.flatMap((a): Anchor[] => {
        if (!isObject(a) || typeof a.text !== 'string' || !a.text.trim()) return [];
        const scene = readRef(a.scene);
        return scene ? [{ scene, text: a.text, n: typeof a.n === 'number' && a.n >= 0 ? Math.floor(a.n) : 0 }] : [];
      });
      if (anchors.length) out.anchors[tagId] = anchors;
    }
  }
  if (typeof raw.count === 'number' && raw.count >= 0) out.count = Math.floor(raw.count);
  if (raw.production === 'full-cg') out.production = 'full-cg';
  if (isObject(raw.kitsu) && typeof raw.kitsu.production === 'string') {
    out.kitsu = { production: raw.kitsu.production, assets: readIdMap(raw.kitsu.assets), sequences: readIdMap(raw.kitsu.sequences) };
  }
  if (Array.isArray(raw.review)) {
    for (const r of raw.review) {
      if (!isObject(r) || (r.kind !== 'tag' && r.kind !== 'scene') || typeof r.id !== 'string' || typeof r.ref !== 'string') continue;
      out.review.push({ id: r.id, kind: r.kind, ref: r.ref, heading: String(r.heading ?? ''), detail: String(r.detail ?? '') });
    }
  }
  if (isObject(raw.tags)) {
    for (const [id, t] of Object.entries(raw.tags)) {
      if (!isObject(t) || typeof t.name !== 'string' || !t.name.trim() || typeof t.category !== 'string' || !t.category.trim()) continue;
      out.tags[id] = {
        name: t.name.trim().slice(0, 80),
        category: t.category.trim(),
        ...(typeof t.notes === 'string' && t.notes ? { notes: t.notes } : {}),
        ...(t.new === true ? { new: true as const } : {}),
      };
    }
  }
  if (isObject(raw.elements)) {
    for (const [key, value] of Object.entries(raw.elements)) {
      if (!isObject(value)) continue;
      out.elements[key] = {
        method: typeof value.method === 'string' && elementMethodIds.has(value.method) ? (value.method as ElementMethod) : '',
        anim: typeof value.anim === 'string' && animIds.has(value.anim) ? (value.anim as AnimationMethod) : '',
        status: typeof value.status === 'string' && statusIds.has(value.status) ? (value.status as AssetStatus) : 'not-started',
        file: typeof value.file === 'string' ? value.file : '',
        ...(typeof value.kind === 'string' && kindIds.has(value.kind) ? { kind: value.kind as AssetKind } : {}),
      };
    }
  }
  return out;
}

function readRef(raw: unknown): SceneRef | null {
  if (!isObject(raw) || typeof raw.heading !== 'string') return null;
  const num = (v: unknown) => (typeof v === 'number' && v >= 0 ? Math.floor(v) : 0);
  return { heading: raw.heading, dup: num(raw.dup), index: num(raw.index) };
}

/** Drops entries that say nothing, so the script carries only real decisions. */
export function compactData(data: BreakdownData): BreakdownData {
  const out = emptyData();
  for (const [k, s] of Object.entries(data.scenes)) {
    if (s.methods.length || s.adr !== null || s.set) out.scenes[k] = s;
  }
  for (const [k, e] of Object.entries(data.elements)) {
    if (e.method || e.anim || e.kind || e.file.trim() || e.status !== 'not-started') out.elements[k] = e;
  }
  for (const [k, a] of Object.entries(data.anchors)) if (a.length) out.anchors[k] = a;
  out.review = data.review;
  if (data.count !== undefined) out.count = data.count;
  out.production = data.production;
  if (data.kitsu) out.kitsu = data.kitsu;
  out.tags = data.tags;
  return out;
}

/** True when the data holds nothing worth writing into the script. */
export const isEmptyData = (d: BreakdownData): boolean =>
  !Object.keys(d.scenes).length && !Object.keys(d.elements).length && !Object.keys(d.anchors).length
  && !d.review.length && d.production === 'live' && !Object.keys(d.tags).length;

/** Moves everything stored for one tag id to another — a tag another program added, now RJJ Draft's own. */
export function moveTag(data: BreakdownData, from: string, to: string): void {
  if (from === to) return;
  const anchors = data.anchors[from];
  if (anchors) {
    const kept = data.anchors[to] ?? [];
    const same = (a: Anchor, b: Anchor) => a.text.toLowerCase() === b.text.toLowerCase() && a.n === b.n && a.scene.heading === b.scene.heading && a.scene.dup === b.scene.dup;
    data.anchors[to] = [...kept, ...anchors.filter((a) => !kept.some((k) => same(a, k)))];
    delete data.anchors[from];
  }
  if (data.elements[from]) {
    if (!data.elements[to]) data.elements[to] = data.elements[from];
    delete data.elements[from];
  }
  delete data.tags[from];
}

/** The tags as the file shows them: every tag of the script, by name and category name. */
export function mirrorTags(tags: TagItem[], categories: TagCategory[]): Record<string, TagMirror> {
  const out: Record<string, TagMirror> = {};
  for (const t of tags) {
    const category = categories.find((c) => c.id === t.categoryId)?.name;
    const name = (t.name || t.text).trim();
    if (!category || !name) continue;
    out[t.id] = { name, category, ...(t.notes ? { notes: t.notes } : {}) };
  }
  return out;
}

/**
 * A scene's key: its heading's stable id when it has one, which survives
 * edits and reordering; otherwise its number.
 */
export const sceneKey = (scene: Pick<ReportScene, 'uid' | 'number'>): string => scene.uid ?? `n:${scene.number}`;

export const sceneEntry = (data: BreakdownData, scene: Pick<ReportScene, 'uid' | 'number'>): SceneEntry =>
  data.scenes[sceneKey(scene)] ?? { methods: [], adr: null };

export const elementEntry = (data: BreakdownData, tagId: string): ElementEntry =>
  data.elements[tagId] ?? { method: '', anim: '', status: 'not-started', file: '' };

/** The scene's methods as they apply: its own, or Full CG in a full-CG film. */
export function sceneMethods(data: BreakdownData, scene: Pick<ReportScene, 'uid' | 'number'>): SceneMethod[] {
  const own = data.scenes[sceneKey(scene)];
  if (own && (own.set || own.methods.length)) return own.methods;
  return data.production === 'full-cg' ? ['full-cg'] : [];
}

// ── What a scene holds ──────────────────────────────────────────────────────

export interface Script {
  scenes: ReportScene[];
  tags: TagItem[];
  categories: TagCategory[];
  data: BreakdownData;
}

const categoryKey = (c: TagCategory) => c.name.trim().toLowerCase();

/** The script's category with this name (any case), if it has one. */
export const categoryNamed = (categories: TagCategory[], name: string): TagCategory | undefined =>
  categories.find((c) => categoryKey(c) === name.trim().toLowerCase());

/** The extra categories the script does not have yet. */
export const missingExtraCategories = (categories: TagCategory[]) =>
  EXTRA_CATEGORIES.filter((c) => !categoryNamed(categories, c.name));

/** Tags marked in the scene, Cast left out — the cast is listed separately. */
export function sceneTags(script: Pick<Script, 'tags'>, scene: Pick<ReportScene, 'tagIds'>): TagItem[] {
  return script.tags.filter((t) => scene.tagIds.has(t.id) && t.categoryId !== 'cast');
}

const isSoundCategory = (categories: TagCategory[], categoryId: string) => {
  if (categoryId === 'sound' || categoryId === 'music') return true;
  const cat = categories.find((c) => c.id === categoryId);
  return !!cat && SOUND_CATEGORY_NAMES.has(categoryKey(cat));
};

const is3dCategory = (categories: TagCategory[], categoryId: string) => {
  const cat = categories.find((c) => c.id === categoryId);
  return !!cat && categoryKey(cat) === '3d asset';
};

/** The element's method as it applies: its own, or CG model for a 3D Asset in a full-CG film. */
export function elementMethod(script: Pick<Script, 'categories' | 'data'>, tag: TagItem): ElementMethod | '' {
  const own = elementEntry(script.data, tag.id).method;
  if (own) return own;
  return script.data.production === 'full-cg' && is3dCategory(script.categories, tag.categoryId) ? 'cg' : '';
}

/** Whether this element has to be built in 3D: its method says so, or it is tagged 3D Asset. */
export function needsAsset(script: Pick<Script, 'categories' | 'data'>, tag: TagItem): boolean {
  return ASSET_METHODS.has(elementMethod(script, tag)) || is3dCategory(script.categories, tag.categoryId);
}

/**
 * The Kitsu asset type an element is sent as: the writer's choice, or a guess
 * from its category, method and whether it speaks or appears as a character.
 */
export function assetKind(script: Pick<Script, 'categories' | 'data' | 'scenes'>, tag: TagItem): AssetKind {
  const own = elementEntry(script.data, tag.id).kind;
  if (own) return own;
  const key = characterKey(nameOf(tag));
  const isCharacter = script.scenes.some((s) => s.speakers.some((n) => characterKey(n) === key) || s.present.some((n) => characterKey(n) === key));
  if (isCharacter || ['cast', 'extras', 'stunts', 'animals'].includes(tag.categoryId)) return 'character';
  if (['set-dressing', 'greenery'].includes(tag.categoryId)) return 'environment';
  const m = elementMethod(script, tag);
  if (m === 'sim' || ['vfx', 'special-effects', 'mechanical-fx', 'optical-fx'].includes(tag.categoryId)) return m === 'cg' ? 'prop' : 'fx';
  return 'prop';
}

/** Whether the element can be animated, and so has an animation method to choose. */
export function animatable(script: Pick<Script, 'categories' | 'data'>, tag: TagItem): boolean {
  const m = elementMethod(script, tag);
  return m === 'cg' || m === 'digital-double' || m === 'ai-gen' || is3dCategory(script.categories, tag.categoryId);
}

/** A VFX scene: shot against a screen or extended, or holding any element done in post. */
export function isVfxScene(script: Script, scene: ReportScene): boolean {
  if (sceneMethods(script.data, scene).some((m) => VFX_SCENE_METHODS.has(m))) return true;
  return sceneTags(script, scene).some((t) => {
    const m = elementMethod(script, t);
    return (m !== '' && m !== 'practical') || t.categoryId === 'vfx' || is3dCategory(script.categories, t.categoryId);
  });
}

export const isScreenScene = (script: Script, scene: ReportScene) =>
  sceneMethods(script.data, scene).some((m) => SCREEN_METHODS.has(m));

/**
 * Whether the scene's dialogue will likely need ADR: a stage with screens
 * (fans, rigging, no real sound to the space), or stunts, effects and
 * vehicles drowning the lines. The writer's own call wins.
 */
export function adrSuggested(script: Script, scene: ReportScene): boolean {
  if (scene.speakers.length === 0) return false;
  // Animation records its dialogue in the booth, never on set.
  if (script.data.production === 'full-cg' && !isScreenScene(script, scene)) return false;
  if (isScreenScene(script, scene)) return true;
  return sceneTags(script, scene).some((t) => ADR_CATEGORY_IDS.has(t.categoryId));
}

export function needsAdr(script: Script, scene: ReportScene): boolean {
  const own = sceneEntry(script.data, scene).adr;
  return own ?? adrSuggested(script, scene);
}

// ── Suggestions ─────────────────────────────────────────────────────────────

export interface Suggestion {
  /** The words in the script, as written. */
  text: string;
  /** Category to tag them under: a built-in id, or an extra category's name. */
  category: string;
  method: ElementMethod | '';
  why: string;
}

/** Words in action that usually mean work in post. Matched as whole words, any case. */
const VFX_WORDS: ReadonlyArray<[RegExp, ElementMethod, string]> = [
  [/\b(explo(?:des?|sion|sions|ding)|blasts?|detonat\w*|fireballs?)\b/i, 'sim', 'explosions are usually a pyro simulation'],
  [/\b(fire|flames?|burning|smoke|sparks|embers|debris|shatter\w*|collaps\w*|crumbl\w*)\b/i, 'sim', 'fire, smoke and destruction are usually simulated'],
  [/\b(rain|downpour|snow\w*|storm|lightning|tornado|tidal wave|flood\w*)\b/i, 'sim', 'weather is often added or extended in post'],
  [/\b(mechs?|robots?|androids?|drones?|cyborgs?|droids?)\b/i, 'cg', 'robots and mechs are usually CG'],
  [/\b(spaceships?|starships?|ships?|shuttles?|spacecraft|asteroids?|planets?|nebulas?|nebulae)\b/i, 'cg', 'space and ships are usually CG'],
  [/\b(creatures?|monsters?|aliens?|dragons?|beasts?)\b/i, 'cg', 'creatures are usually CG'],
  [/\b(holo\w*|portals?|lasers?|force ?fields?|energy (?:beam|blast|shield)s?|teleport\w*)\b/i, 'comp', 'energy and screen effects are usually added in comp'],
  [/\b(crowds?|army|armies|hordes?|swarms?)\b/i, 'cg', 'large crowds are often CG'],
  [/\b(skyline|megacity|futuristic city|cityscape)\b/i, 'matte', 'skylines are often a matte painting or set extension'],
];

/** Sounds written the screenwriter's way: a word in capitals inside action. */
const CAPS_WORD = /\b[A-Z][A-Z'-]{2,}\b/g;
const CAPS_IGNORE: ReadonlySet<string> = new Set([
  'INT', 'EXT', 'DAY', 'NIGHT', 'CONT', 'CONTINUOUS', 'LATER', 'MOMENTS', 'MORNING', 'EVENING', 'DAWN', 'DUSK',
  'POV', 'V.O', 'O.S', 'O.C', 'CUT', 'FADE', 'SFX', 'VFX', 'THE', 'AND', 'BUT', 'FOR', 'NOT', 'ALL',
  'SUPER', 'TITLE', 'INSERT', 'BACK', 'FLASHBACK', 'END', 'BEAT', 'SLOW', 'MOTION', 'CLOSE', 'ANGLE', 'WIDE',
]);

/**
 * Elements the scene's action suggests and the script has not tagged yet.
 * Only a starting point: every one is the writer's to accept.
 */
export function suggestionsFor(script: Pick<Script, 'tags'>, scene: ReportScene, castNames: Iterable<string>): Suggestion[] {
  const tagged = new Set(script.tags.filter((t) => scene.tagIds.has(t.id)).map((t) => (t.name || t.text).trim().toUpperCase()));
  // Every word of every name: characters are introduced in capitals too
  // ("A HOODED FIGURE enters"), and neither word is a sound.
  const cast = new Set<string>();
  for (const name of [...castNames, ...scene.speakers, ...scene.present]) {
    for (const word of name.toUpperCase().replace(/\(.*?\)/g, ' ').split(/[^\p{L}\p{N}'-]+/u)) if (word) cast.add(word);
  }
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  const add = (s: Suggestion) => {
    const key = s.text.toUpperCase();
    if (seen.has(key) || tagged.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  for (const [pattern, method, why] of VFX_WORDS) {
    const global = new RegExp(pattern.source, 'gi');
    for (const m of scene.action.matchAll(global)) add({ text: m[0], category: 'vfx', method, why });
  }
  for (const line of scene.action.split('\n')) {
    // A line with no lower case at all is a title, a super or a logo card, not sound.
    if (!/\p{Ll}/u.test(line)) continue;
    const caps = [...line.matchAll(CAPS_WORD)];
    caps.forEach((m, i) => {
      const word = m[0].replace(/[-']+$/, '');
      if (word.length < 3 || CAPS_IGNORE.has(word) || cast.has(word)) return;
      // Capitals in a row ("RJJ FILMS LOGO", "A HOODED FIGURE") name a thing
      // or a person; a sound cue stands alone ("Tyres SCREECH and horns BLARE").
      const gap = (a: RegExpMatchArray, b: RegExpMatchArray) => /^[\s,&-]*$/.test(line.slice(a.index! + a[0].length, b.index!));
      if ((i > 0 && gap(caps[i - 1], m)) || (i + 1 < caps.length && gap(m, caps[i + 1]))) return;
      add({ text: word, category: 'sound', method: '', why: 'a word in capitals in action is usually a sound cue' });
    });
  }
  return out;
}

// ── Summary and reports ─────────────────────────────────────────────────────

export interface Summary {
  scenes: number;
  /** Page count in eighths, the industry measure. */
  eighths: number;
  vfxScenes: number;
  screenScenes: number;
  adrScenes: number;
  /** Scenes needing a capture session for at least one performer. */
  captureScenes: number;
  assets: number;
  assetsApproved: number;
  byStatus: Record<AssetStatus, number>;
}

/** Each element that needs a 3D asset, once, with the scenes it appears in. */
export function assetList(script: Script): Array<{ tag: TagItem; entry: ElementEntry; scenes: ReportScene[] }> {
  const out: Array<{ tag: TagItem; entry: ElementEntry; scenes: ReportScene[] }> = [];
  for (const tag of script.tags) {
    if (tag.categoryId === 'cast' || !needsAsset(script, tag)) continue;
    out.push({ tag, entry: { ...elementEntry(script.data, tag.id), method: elementMethod(script, tag) }, scenes: scenesWith(script, tag) });
  }
  return out.sort((a, b) => nameOf(a.tag).localeCompare(nameOf(b.tag)));
}

/** Where an element appears: tagged in the scene, or — for a character — speaking or present there. */
export function scenesWith(script: Script, tag: TagItem): ReportScene[] {
  const key = characterKey(nameOf(tag));
  return script.scenes.filter((s) => s.tagIds.has(tag.id)
    || s.speakers.some((n) => characterKey(n) === key) || s.present.some((n) => characterKey(n) === key));
}

export interface CaptureRow { scene: ReportScene; tag: TagItem; method: AnimationMethod; speeches: number; words: number }

/** Every scene each captured performer is in, with their lines there — the sessions to book. */
export function captureList(script: Script): CaptureRow[] {
  const rows: CaptureRow[] = [];
  for (const tag of script.tags) {
    const anim = elementEntry(script.data, tag.id).anim;
    if (!anim || !CAPTURE_METHODS.has(anim)) continue;
    const key = characterKey(nameOf(tag));
    for (const scene of scenesWith(script, tag)) {
      let speeches = 0;
      let words = 0;
      for (const [name, d] of scene.dialogue) if (characterKey(name) === key) { speeches += d.speeches; words += d.words; }
      rows.push({ scene, tag, method: anim, speeches, words });
    }
  }
  return rows.sort((a, b) => a.scene.index - b.scene.index || nameOf(a.tag).localeCompare(nameOf(b.tag)));
}

export function summarize(script: Script): Summary {
  const byStatus = Object.fromEntries(ASSET_STATUSES.map((s) => [s.id, 0])) as Record<AssetStatus, number>;
  const assets = assetList(script);
  for (const a of assets) byStatus[a.entry.status]++;
  return {
    scenes: script.scenes.length,
    eighths: script.scenes.reduce((n, s) => n + s.eighths, 0),
    vfxScenes: script.scenes.filter((s) => isVfxScene(script, s)).length,
    screenScenes: script.scenes.filter((s) => isScreenScene(script, s)).length,
    adrScenes: script.scenes.filter((s) => needsAdr(script, s)).length,
    captureScenes: new Set(captureList(script).map((r) => r.scene.index)).size,
    assets: assets.length,
    assetsApproved: byStatus.approved,
    byStatus,
  };
}

/** "3 4/8" — pages and eighths, as breakdown sheets write them. */
export function formatPages(eighths: number): string {
  const whole = Math.floor(eighths / 8);
  const rest = eighths % 8;
  if (!rest) return String(whole);
  return whole ? `${whole} ${rest}/8` : `${rest}/8`;
}

const nameOf = (t: TagItem) => (t.name || t.text).trim();
const label = <T extends { id: string; label: string }>(list: readonly T[], id: string) => list.find((x) => x.id === id)?.label ?? '';
const categoryName = (categories: TagCategory[], id: string) => categories.find((c) => c.id === id)?.name ?? id;

export function vfxBreakdownReport(script: Script): ReportTable {
  const rows = script.scenes.filter((s) => isVfxScene(script, s)).map((scene) => {
    const methods = sceneMethods(script.data, scene);
    const elements = sceneTags(script, scene)
      .filter((t) => !isSoundCategory(script.categories, t.categoryId))
      .map((t) => {
        const m = elementMethod(script, t);
        return m ? `${nameOf(t)} (${label(ELEMENT_METHODS, m)})` : nameOf(t);
      });
    return [
      scene.number,
      scene.heading,
      formatPages(scene.eighths),
      methods.map((m) => label(SCENE_METHODS, m)).join(', '),
      elements.join('; '),
      needsAdr(script, scene) ? 'Yes' : '',
    ];
  });
  const sum = summarize(script);
  return {
    title: 'VFX Breakdown',
    columns: ['Scene', 'Heading', 'Pages', 'Shooting method', 'Elements', 'ADR'],
    rows,
    summary: `${sum.vfxScenes} of ${sum.scenes} scenes involve VFX · ${sum.screenScenes} on a screen stage`,
    repeatColumns: 2,
  };
}

export function assetListReport(script: Script): ReportTable {
  const assets = assetList(script);
  const sum = summarize(script);
  return {
    title: 'Asset List',
    columns: ['Asset', 'Category', 'Method', 'Animation', 'Status', 'File', 'Scenes'],
    rows: assets.map(({ tag, entry, scenes }) => [
      nameOf(tag),
      categoryName(script.categories, tag.categoryId),
      label(ELEMENT_METHODS, entry.method),
      label(ANIMATION_METHODS, entry.anim),
      label(ASSET_STATUSES, entry.status),
      entry.file,
      scenes.map((s) => s.number).join(', '),
    ]),
    summary: `${sum.assets} assets · ${sum.assetsApproved} approved`,
    repeatColumns: 1,
  };
}

export function soundSpottingReport(script: Script): ReportTable {
  const rows: Array<Array<string | number>> = [];
  for (const scene of script.scenes) {
    const sounds = sceneTags(script, scene).filter((t) => isSoundCategory(script.categories, t.categoryId));
    for (const t of sounds) rows.push([scene.number, scene.heading, categoryName(script.categories, t.categoryId), nameOf(t), t.notes ?? '']);
    if (needsAdr(script, scene)) rows.push([scene.number, scene.heading, 'ADR', scene.speakers.join(', '), 'Dialogue likely needs replacing']);
  }
  return {
    title: 'Sound Spotting List',
    columns: ['Scene', 'Heading', 'Type', 'Cue', 'Notes'],
    rows,
    summary: `${rows.length} cues across ${script.scenes.length} scenes`,
    repeatColumns: 2,
  };
}

export function captureReport(script: Script): ReportTable {
  const rows = captureList(script);
  const performers = new Set(rows.map((r) => r.tag.id)).size;
  return {
    title: 'Performance Capture List',
    columns: ['Scene', 'Heading', 'Performer', 'Capture', 'Speeches', 'Words'],
    rows: rows.map((r) => [r.scene.number, r.scene.heading, nameOf(r.tag), label(ANIMATION_METHODS, r.method), r.speeches, r.words]),
    summary: `${performers} performer${performers === 1 ? '' : 's'} across ${new Set(rows.map((r) => r.scene.index)).size} scenes`,
    repeatColumns: 2,
  };
}
