/** A small script shaped like the brand film, shared by the Kitsu tests. */
import type { JSONContent } from '@tiptap/core';
import { collectReportScenes } from '@core/utils/scriptReports';
import { activeTimingOptions } from '@core/utils/scriptTiming';
import { DEFAULT_PAGE_LAYOUT, DEFAULT_TAG_CATEGORIES, type TagItem } from '@core/stores/editorStore';
import { emptyData, type Script } from '../model';

const TIMING = activeTimingOptions(DEFAULT_PAGE_LAYOUT);
const t = (text: string): JSONContent => ({ type: 'text', text });
const p = (type: string, text: string): JSONContent => ({ type, content: [t(text)] });
const section = (text: string, level = 1): JSONContent => ({ type: 'section', attrs: { level }, content: [t(text)] });

export const SAMPLE: JSONContent = { type: 'doc', content: [
  section('Sequence 1: The Commute'),
  p('sceneHeading', "INT. ANIL'S CAR - MOVING - MORNING"),
  p('action', 'Anil drives. NEXUS glows on the dash.'),
  p('character', 'ANIL'), p('dialogue', 'Morning.'),
  section('Sequence 2: Server City'),
  section('Racks', 2),
  p('sceneHeading', 'EXT. SERVER CITY - NIGHT'),
  p('action', 'Towers of racks hum.'),
  p('sceneHeading', 'EXT. SERVER CITY - CONTINUOUS'),
  p('action', 'Anil walks in.'),
] };

const A3D = { id: 'a3d', name: '3D Asset', color: '', isBuiltIn: false };
const tag = (id: string, name: string, notes = ''): TagItem =>
  ({ id, categoryId: 'a3d', name, text: name, notes, sceneId: null, elementType: 'action', createdAt: '' });

export function sampleScript(): Script {
  const scenes = collectReportScenes(SAMPLE, TIMING);
  scenes[0].tagIds.add('anil').add('car');
  scenes[1].tagIds.add('city');
  const data = emptyData();
  data.production = 'full-cg';
  data.elements.anil = { method: '', anim: 'video-mocap', status: 'rigging', file: 'D:/RJJ/chr_anil.hip' };
  data.elements.city = { method: '', anim: '', status: 'modelling', file: '', kind: 'environment' };
  data.elements.car = { method: '', anim: '', status: 'not-started', file: '', kind: 'environment' };
  return { scenes, tags: [tag('anil', 'ANIL', '3d character'), tag('city', 'Server City'), tag('car', "ANIL'S CAR")], categories: [...DEFAULT_TAG_CATEGORIES, A3D], data };
}

