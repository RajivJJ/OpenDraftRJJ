import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { collectReportScenes } from '@core/utils/scriptReports';
import { activeTimingOptions } from '@core/utils/scriptTiming';
import { DEFAULT_PAGE_LAYOUT, DEFAULT_TAG_CATEGORIES, type TagItem } from '@core/stores/editorStore';
import { pmDoc } from '@core/test/screenplaySchema';
import {
  adrSuggested, assetList, assetListReport, compactData, emptyData, formatPages, isVfxScene, missingExtraCategories,
  needsAdr, readData, sceneKey, soundSpottingReport, suggestionsFor, summarize, vfxBreakdownReport, type Script,
} from './model';
import { findInScene } from './script';

const TIMING = activeTimingOptions(DEFAULT_PAGE_LAYOUT);

const text = (t: string, tagId?: string, categoryId?: string): JSONContent =>
  tagId ? { type: 'text', text: t, marks: [{ type: 'productionTag', attrs: { tagId, categoryId, color: '#000' } }] } : { type: 'text', text: t };
const p = (type: string, ...content: JSONContent[]): JSONContent => ({ type, content });
const heading = (t: string, uid: string): JSONContent => ({ type: 'sceneHeading', attrs: { sceneUid: uid }, content: [text(t)] });

/** Two scenes: a rooftop with a tagged mech and an explosion, and a quiet kitchen. */
const DOC: JSONContent = {
  type: 'doc',
  content: [
    heading('EXT. ROOFTOP - NIGHT', 'roof'),
    p('action', text('The '), text('MECH', 'mech', 'vfx'), text(' lands. It explodes in a fireball. A loud CRASH. KAI dives.')),
    p('character', text('KAI')),
    p('dialogue', text('Move!')),
    heading('INT. KITCHEN - DAY', 'kitchen'),
    p('action', text('Kettle on. Their relationship is quiet.')),
    p('character', text('MEI')),
    p('dialogue', text('Tea?')),
  ],
};

const tag = (id: string, categoryId: string, name: string): TagItem =>
  ({ id, categoryId, name, text: name, notes: '', sceneId: null, elementType: 'action', createdAt: '' });

function script(data = emptyData(), tags: TagItem[] = [tag('mech', 'vfx', 'MECH')]): Script {
  return { scenes: collectReportScenes(DOC, TIMING), tags, categories: [...DEFAULT_TAG_CATEGORIES], data };
}

describe('stored data', () => {
  it('keeps only known values and drops junk', () => {
    const d = readData({ scenes: { a: { methods: ['green-screen', 'nonsense'], adr: 'maybe' } }, elements: { t: { method: 'cg', status: 'bogus', file: 7 } }, extra: 1 });
    expect(d.scenes.a).toEqual({ methods: ['green-screen'], adr: null });
    expect(d.elements.t).toEqual({ method: 'cg', status: 'not-started', file: '' });
    expect(readData(null)).toEqual(emptyData());
  });

  it('saves only entries that record a decision', () => {
    const d = emptyData();
    d.scenes.a = { methods: [], adr: null };
    d.scenes.b = { methods: ['stage'], adr: null };
    d.elements.x = { method: '', status: 'not-started', file: '' };
    d.elements.y = { method: '', status: 'not-started', file: 'mech.usd' };
    expect(Object.keys(compactData(d).scenes)).toEqual(['b']);
    expect(Object.keys(compactData(d).elements)).toEqual(['y']);
  });

  it('keys a scene by its heading id, or its number without one', () => {
    expect(sceneKey({ uid: 'roof', number: '1' })).toBe('roof');
    expect(sceneKey({ uid: null, number: '12A' })).toBe('n:12A');
  });
});

describe('suggestions', () => {
  it('finds VFX words and sounds in capitals, skipping cast and what is tagged', () => {
    const s = script();
    const out = suggestionsFor(s, s.scenes[0], ['KAI']);
    const byText = Object.fromEntries(out.map((x) => [x.text.toUpperCase(), x]));
    expect(byText.EXPLODES).toMatchObject({ category: 'vfx', method: 'sim' });
    expect(byText.FIREBALL).toMatchObject({ category: 'vfx', method: 'sim' });
    expect(byText.CRASH).toMatchObject({ category: 'sound' });
    expect(byText.KAI).toBeUndefined();
    expect(byText.MECH).toBeUndefined();
  });

  it('skips each word of a character introduced in capitals', () => {
    const doc: JSONContent = { type: 'doc', content: [
      heading('EXT. STREET - NIGHT', 's'),
      p('action', text('A HOODED FIGURE steps out. A loud SMASH.')),
      p('character', text('HOODED FIGURE')),
      p('dialogue', text('Run.')),
    ] };
    const scene = collectReportScenes(doc, TIMING)[0];
    expect(suggestionsFor({ tags: [] }, scene, []).map((x) => x.text)).toEqual(['SMASH']);
  });

  it('suggests nothing for a quiet scene, and never "ship" inside "relationship"', () => {
    const s = script();
    expect(suggestionsFor(s, s.scenes[1], [])).toEqual([]);
  });
});

describe('VFX and ADR', () => {
  it('a scene with an element done in post is a VFX scene', () => {
    const s = script();
    expect(isVfxScene(s, s.scenes[0])).toBe(true);
    expect(isVfxScene(s, s.scenes[1])).toBe(false);
  });

  it('a green-screen scene with dialogue suggests ADR; the writer can overrule it', () => {
    const d = emptyData();
    d.scenes.kitchen = { methods: ['green-screen'], adr: null };
    const s = script(d);
    expect(isVfxScene(s, s.scenes[1])).toBe(true);
    expect(adrSuggested(s, s.scenes[1])).toBe(true);
    d.scenes.kitchen.adr = false;
    expect(needsAdr(script(d), s.scenes[1])).toBe(false);
  });

  it('offers the extra categories the script lacks', () => {
    expect(missingExtraCategories(DEFAULT_TAG_CATEGORIES).map((c) => c.name)).toEqual(['3D Asset', 'Foley', 'Ambience']);
    expect(missingExtraCategories([...DEFAULT_TAG_CATEGORIES, { id: 'x', name: 'foley', color: '', isBuiltIn: false }]).map((c) => c.name))
      .toEqual(['3D Asset', 'Ambience']);
  });
});

describe('summary and reports', () => {
  const d = emptyData();
  d.elements.mech = { method: 'cg', status: 'rigging', file: 'D:/assets/mech.usd' };
  d.scenes.roof = { methods: ['green-screen', 'set-extension'], adr: null };
  const tags = [tag('mech', 'vfx', 'MECH'), tag('crash', 'sound', 'CRASH')];

  it('counts scenes, pages and assets', () => {
    const sum = summarize(script(d, tags));
    expect(sum).toMatchObject({ scenes: 2, vfxScenes: 1, screenScenes: 1, adrScenes: 1, assets: 1, assetsApproved: 0 });
    expect(sum.byStatus.rigging).toBe(1);
  });

  it('lists each asset once with its scenes', () => {
    const list = assetList(script(d, tags));
    expect(list.map((a) => [a.tag.name, a.scenes.map((s) => s.number)])).toEqual([['MECH', ['1']]]);
    expect(assetListReport(script(d, tags)).rows[0]).toEqual(['MECH', 'Visual Effects', 'CG model', 'Rigging', 'D:/assets/mech.usd', '1']);
  });

  it('VFX breakdown names the method of each element', () => {
    const row = vfxBreakdownReport(script(d, tags)).rows[0];
    expect(row[3]).toBe('Green screen, Set extension');
    expect(row[4]).toBe('MECH (CG model)');
    expect(row[5]).toBe('Yes');
  });

  it('sound spotting lists tagged sounds and ADR', () => {
    const s = script(d, tags);
    s.scenes[0].tagIds.add('crash');
    const rows = soundSpottingReport(s).rows;
    expect(rows).toContainEqual(['1', 'EXT. ROOFTOP - NIGHT', 'Sound', 'CRASH', '']);
    expect(rows.some((r) => r[2] === 'ADR')).toBe(true);
  });

  it('writes pages in eighths', () => {
    expect(formatPages(0)).toBe('0');
    expect(formatPages(5)).toBe('5/8');
    expect(formatPages(28)).toBe('3 4/8');
  });
});

describe('finding words in a scene', () => {
  const doc = pmDoc(DOC);
  const scenes = collectReportScenes(DOC, TIMING);

  it('finds a whole word in the scene asked for', () => {
    const hit = findInScene(doc, scenes[0], scenes[1], 'fireball');
    expect(hit && doc.textBetween(hit.from, hit.to)).toBe('fireball');
  });

  it('matches across mark boundaries and in any case', () => {
    const hit = findInScene(doc, scenes[0], scenes[1], 'crash');
    expect(hit && doc.textBetween(hit.from, hit.to)).toBe('CRASH');
  });

  it('stays inside its scene and matches whole words only', () => {
    expect(findInScene(doc, scenes[1], undefined, 'fireball')).toBeNull();
    expect(findInScene(doc, scenes[1], undefined, 'ship')).toBeNull();
  });
});
