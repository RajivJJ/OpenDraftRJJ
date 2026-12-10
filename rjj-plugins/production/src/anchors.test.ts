import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { collectReportScenes } from '@core/utils/scriptReports';
import { activeTimingOptions } from '@core/utils/scriptTiming';
import { DEFAULT_PAGE_LAYOUT } from '@core/stores/editorStore';
import { pmDoc } from '@core/test/screenplaySchema';
import { collectAnchors, countAnchors, findScene, planRestore, reconcileScenes, sceneRefOf, wordMatches } from './anchors';
import { emptyData, sceneKey } from './model';
import { findInScene } from './script';

const TIMING = activeTimingOptions(DEFAULT_PAGE_LAYOUT);
const t = (text: string, tagId?: string): JSONContent =>
  tagId ? { type: 'text', text, marks: [{ type: 'productionTag', attrs: { tagId, categoryId: 'vfx', color: '#000' } }] } : { type: 'text', text };
const p = (type: string, ...content: JSONContent[]): JSONContent => ({ type, content });
const h = (text: string, uid?: string): JSONContent => ({ type: 'sceneHeading', attrs: uid ? { sceneUid: uid } : {}, content: [t(text)] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const scenesOf = (d: JSONContent) => collectReportScenes(d, TIMING);

/** As tagged in RJJ Draft: the second "mech" in the rooftop is tagged, and the rain in the alley. */
const TAGGED = doc(
  h('EXT. ROOFTOP - NIGHT', 'u1'),
  p('action', t('A mech watches. The '), t('mech', 'mech'), t(' lands hard.')),
  h('EXT. ALLEY - NIGHT', 'u2'),
  p('action', t('Heavy '), t('rain', 'rain'), t(' falls.')),
);

describe('recording where highlights are', () => {
  it('records the scene, the words, and which match of them', () => {
    const anchors = collectAnchors(TAGGED, scenesOf(TAGGED));
    expect(anchors.get('mech')).toEqual([{ scene: { heading: 'EXT. ROOFTOP - NIGHT', dup: 0, index: 0 }, text: 'mech', n: 1 }]);
    expect(anchors.get('rain')).toEqual([{ scene: { heading: 'EXT. ALLEY - NIGHT', dup: 0, index: 1 }, text: 'rain', n: 0 }]);
    expect(countAnchors(anchors)).toBe(2);
  });

  it('joins a highlight split across formatting into one', () => {
    const d = doc(h('INT. LAB - DAY'), p('action', t('The '), t('giant ', 'g'), { type: 'text', text: 'robot', marks: [{ type: 'bold' }, { type: 'productionTag', attrs: { tagId: 'g' } }] }, t(' wakes.')));
    expect(collectAnchors(d, scenesOf(d)).get('g')?.[0].text).toBe('giant robot');
  });

  it('counts matches the same way the restore finds them', () => {
    const scenes = scenesOf(TAGGED);
    const a = collectAnchors(TAGGED, scenes).get('mech')![0];
    const pm = pmDoc(TAGGED);
    const hit = findInScene(pm, scenes[0], scenes[1], a.text, a.n)!;
    // The second "mech", not the first.
    expect(pm.textBetween(0, hit.from).endsWith('The ')).toBe(true);
  });

  it('matches whole words only', () => {
    expect(wordMatches('ship relationship ships Ship', 'ship')).toEqual([0, 24]);
  });
});

describe('putting highlights back after the file was rewritten', () => {
  const recorded = () => {
    const data = emptyData();
    for (const [id, list] of collectAnchors(TAGGED, scenesOf(TAGGED))) data.anchors[id] = list;
    data.count = 2;
    return data;
  };
  const live = new Set(['mech', 'rain']);

  it('finds every highlight again when only other lines changed', () => {
    const after = doc(h('EXT. ROOFTOP - NIGHT'), p('action', t('A mech watches. The mech lands hard. Glass rains down.')), p('character', t('KAI')), p('dialogue', t('Move!')),
      h('EXT. ALLEY - NIGHT'), p('action', t('Heavy rain falls.')));
    const { targets, review } = planRestore(scenesOf(after), recorded(), live);
    expect(review).toEqual([]);
    expect(targets.map((x) => [x.tagId, x.scene.heading, x.n])).toEqual([['mech', 'EXT. ROOFTOP - NIGHT', 1], ['rain', 'EXT. ALLEY - NIGHT', 0]]);
  });

  it('follows scenes that were reordered or had scenes added before them', () => {
    const after = doc(h('INT. COLD OPEN - DAY'), p('action', t('New.')), h('EXT. ALLEY - NIGHT'), p('action', t('Heavy rain falls.')), h('EXT. ROOFTOP - NIGHT'), p('action', t('A mech watches. The mech lands.')));
    const { targets } = planRestore(scenesOf(after), recorded(), live);
    expect(targets.map((x) => [x.tagId, x.scene.index])).toEqual([['mech', 2], ['rain', 1]]);
  });

  it('matches a renamed heading by position when the scene count is unchanged', () => {
    const after = doc(h('EXT. HELIPAD - NIGHT'), p('action', t('A mech watches. The mech lands.')), h('EXT. ALLEY - NIGHT'), p('action', t('Rain.')));
    const { targets, review } = planRestore(scenesOf(after), recorded(), live);
    expect(targets.find((x) => x.tagId === 'mech')?.scene.heading).toBe('EXT. HELIPAD - NIGHT');
    expect(review).toEqual([]);
  });

  it('lists a highlight for review when its scene is gone', () => {
    const after = doc(h('EXT. ALLEY - NIGHT'), p('action', t('Heavy rain falls.')));
    const { targets, review } = planRestore(scenesOf(after), recorded(), live);
    expect(targets.map((x) => x.tagId)).toEqual(['rain']);
    expect(review).toMatchObject([{ kind: 'tag', ref: 'mech', heading: 'EXT. ROOFTOP - NIGHT', detail: 'mech' }]);
  });

  it('does not put back a tag deleted since', () => {
    const { targets } = planRestore(scenesOf(TAGGED), recorded(), new Set(['rain']));
    expect(targets.map((x) => x.tagId)).toEqual(['rain']);
  });

  it('cannot find words that were rewritten — the editor side reports them', () => {
    const after = doc(h('EXT. ROOFTOP - NIGHT'), p('action', t('A robot lands hard.')), h('EXT. ALLEY - NIGHT'), p('action', t('Heavy rain falls.')));
    const scenes = scenesOf(after);
    const mech = planRestore(scenes, recorded(), live).targets.find((x) => x.tagId === 'mech')!;
    expect(findInScene(pmDoc(after), mech.scene, scenes[1], mech.text, mech.n)).toBeNull();
    expect(findInScene(pmDoc(after), mech.scene, scenes[1], mech.text)).toBeNull();
  });
});

describe('scene decisions after the file was rewritten', () => {
  it('moves a decision to the scene with the same heading, whatever its key now', () => {
    const before = scenesOf(TAGGED);
    const data = emptyData();
    data.scenes.u1 = { methods: ['green-screen'], adr: null, ref: sceneRefOf(before, before[0]) };
    data.count = 2;
    // Read back from Fountain: no heading ids, and a scene added in front.
    const after = scenesOf(doc(h('INT. NEW - DAY'), h('EXT. ROOFTOP - NIGHT'), h('EXT. ALLEY - NIGHT')));
    const out = reconcileScenes(after, data);
    expect(out.review).toEqual([]);
    expect(out.scenes[sceneKey(after[1])]?.methods).toEqual(['green-screen']);
    expect(out.scenes.u1).toBeUndefined();
  });

  it('tells repeated headings apart by order', () => {
    const d = doc(h('EXT. STREET - NIGHT'), h('INT. CAR - NIGHT'), h('EXT. STREET - NIGHT'));
    const scenes = scenesOf(d);
    const ref = sceneRefOf(scenes, scenes[2]);
    expect(ref.dup).toBe(1);
    expect(findScene(scenes, ref, 3)?.index).toBe(2);
  });

  it('keeps a decision whose scene is gone, and lists it', () => {
    const before = scenesOf(TAGGED);
    const data = emptyData();
    data.scenes.u1 = { methods: ['led-volume'], adr: true, ref: sceneRefOf(before, before[0]) };
    data.count = 2;
    const after = scenesOf(doc(h('EXT. ALLEY - NIGHT')));
    const out = reconcileScenes(after, data);
    expect(out.scenes.u1.methods).toEqual(['led-volume']);
    expect(out.review).toMatchObject([{ kind: 'scene', ref: 'u1', heading: 'EXT. ROOFTOP - NIGHT', detail: 'LED volume, ADR needed' }]);
  });
});
