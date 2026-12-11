import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { collectReportScenes } from '@core/utils/scriptReports';
import { activeTimingOptions } from '@core/utils/scriptTiming';
import { DEFAULT_PAGE_LAYOUT } from '@core/stores/editorStore';
import { cleanTitle, kitsuAssetName, planSend, rememberKinds, sequencesOf, stepStates } from './plan';
import { apiRoot } from './client';
import { SAMPLE, sampleScript } from './fixture';

const TIMING = activeTimingOptions(DEFAULT_PAGE_LAYOUT);
const p = (type: string, text: string): JSONContent => ({ type, content: [{ type: 'text', text }] });

describe('sequences from the script', () => {
  it('makes one sequence per outermost section, numbered SQ010, SQ020, with its scenes', () => {
    const seqs = sequencesOf(SAMPLE, collectReportScenes(SAMPLE, TIMING));
    expect(seqs.map((s) => [s.code, s.title, s.scenes.map((x) => x.number)])).toEqual([
      ['SQ010', 'The Commute', ['1']],
      ['SQ020', 'Server City', ['2', '3']],
    ]);
  });

  it('gives each scene its own sequence when the script has no sections', () => {
    const doc: JSONContent = { type: 'doc', content: [p('sceneHeading', 'INT. A - DAY'), p('sceneHeading', 'INT. B - DAY')] };
    expect(sequencesOf(doc, collectReportScenes(doc, TIMING)).map((s) => s.code)).toEqual(['SQ010', 'SQ020']);
  });

  it('drops "Sequence 1:" from a title', () => {
    expect(cleanTitle('Sequence 1: The Commute')).toBe('The Commute');
    expect(cleanTitle('SQ 2 - Server City')).toBe('Server City');
    expect(cleanTitle('Act One')).toBe('Act One');
  });
});

describe('asset names', () => {
  it('prefixes by type and title-cases the words', () => {
    expect(kitsuAssetName('ANIL', 'character')).toBe('CHR_Anil');
    expect(kitsuAssetName("ANIL'S CAR", 'environment')).toBe('ENV_Anils_Car');
    expect(kitsuAssetName('server city', 'environment')).toBe('ENV_Server_City');
    expect(kitsuAssetName('energy beam', 'fx')).toBe('FX_Energy_Beam');
  });
  it('keeps a name that already has its prefix', () => {
    expect(kitsuAssetName('CHR_Nexus', 'character')).toBe('CHR_Nexus');
  });
});

describe('build status to Kitsu steps', () => {
  const steps = [{ id: 'm', name: 'Modeling' }, { id: 's', name: 'Shading' }, { id: 'r', name: 'Rigging' }];
  it('marks steps before the current one done and the current one in progress', () => {
    expect(stepStates('rigging', steps)).toEqual({ m: 'done', s: 'done', r: 'wip' });
    expect(stepStates('texturing', steps)).toEqual({ m: 'done', s: 'wip', r: 'todo' });
    expect(stepStates('modelling', steps)).toEqual({ m: 'wip', s: 'todo', r: 'todo' });
  });
  it('handles not started, approved, and a step the production lacks', () => {
    expect(stepStates('not-started', steps)).toEqual({ m: 'todo', s: 'todo', r: 'todo' });
    expect(stepStates('approved', steps)).toEqual({ m: 'done', s: 'done', r: 'done' });
    // No look-dev step: everything the production has is done.
    expect(stepStates('look-dev', steps)).toEqual({ m: 'done', s: 'done', r: 'done' });
    const withLookDev = [...steps.slice(0, 2), { id: 'l', name: 'Look-dev' }, steps[2]];
    expect(stepStates('look-dev', withLookDev)).toEqual({ m: 'done', s: 'done', l: 'wip', r: 'todo' });
  });
});

describe('the plan', () => {
  const snap = { assetTypes: { Character: 'tc', Environment: 'te', Prop: 'tp', FX: 'tf' }, assets: [], sequences: [] };

  it('creates sequences and assets that are not there, with the right types', () => {
    const plan = planSend(sampleScript(), SAMPLE, snap, { assets: {}, sequences: {} });
    expect(plan.sequences.map((s) => [s.code, s.action])).toEqual([['SQ010', 'create'], ['SQ020', 'create']]);
    expect(plan.assets.map((a) => [a.name, a.kitsuType, a.action]).sort()).toEqual([
      ['CHR_Anil', 'Character', 'create'], ['ENV_Anils_Car', 'Environment', 'create'], ['ENV_Server_City', 'Environment', 'create'],
    ]);
    const anil = plan.assets.find((a) => a.name === 'CHR_Anil')!;
    expect(anil.description).toContain('3d character');
    expect(anil.description).toContain('Animation: Video mocap');
    expect(anil.description).toContain('In SQ010');
  });

  it('updates what was sent before, even renamed, and leaves unchanged items alone', () => {
    const script = sampleScript();
    const first = planSend(script, SAMPLE, snap, { assets: {}, sequences: {} });
    const there = {
      ...snap,
      sequences: first.sequences.map((s, i) => ({ id: `q${i}`, name: s.code, description: s.title })),
      assets: first.assets.map((a, i) => ({ id: `k${i}`, name: a.name, typeId: 'x', description: a.description })),
    };
    const known = { assets: Object.fromEntries(first.assets.map((a, i) => [a.tag.id, `k${i}`])), sequences: {} };
    expect(planSend(script, SAMPLE, there, known).assets.every((a) => a.action === 'same')).toBe(true);
    rememberKinds(script.data, first);
    script.tags[0].name = 'ANIL KUMAR';
    const renamed = planSend(script, SAMPLE, there, known).assets.find((a) => a.tag.id === 'anil')!;
    expect([renamed.action, renamed.name, renamed.id]).toEqual(['update', 'CHR_Anil_Kumar', known.assets.anil]);
  });

  it('holds back assets whose type the production lacks, and says which', () => {
    const plan = planSend(sampleScript(), SAMPLE, { ...snap, assetTypes: { Character: 'tc' } }, { assets: {}, sequences: {} });
    expect(plan.assets.map((a) => a.name)).toEqual(['CHR_Anil']);
    expect(plan.missingTypes).toEqual(['Environment']);
  });
});

describe('Kitsu address', () => {
  it('accepts the address as people type it', () => {
    expect(apiRoot('localhost:8012')).toBe('http://localhost:8012/api');
    expect(apiRoot('http://localhost:8012/')).toBe('http://localhost:8012/api');
    expect(apiRoot('https://kitsu.example.com/api')).toBe('https://kitsu.example.com/api');
  });
});
