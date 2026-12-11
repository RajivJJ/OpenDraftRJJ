/**
 * A .fountain file as this server reads and writes it.
 *
 * The script text is edited as text, line for line, so whatever Hermes or the
 * writer typed — spacing, notes, boneyard — stays as it was. Core's own
 * parser reads the same text to find the scenes, page counts and speakers
 * RJJ Draft shows, and the two must agree on where the scenes are before any
 * scene is changed.
 *
 * The breakdown lives in the file's plugin-data block, as RJJ Draft writes
 * it; other plugins' entries in that block are kept untouched.
 */
import { createHash } from 'node:crypto';
import { parseFountain } from '@core/utils/fountainParser';
import { collectReportScenes, type ReportScene } from '@core/utils/scriptReports';
import { activeTimingOptions } from '@core/utils/scriptTiming';
import { DEFAULT_PAGE_LAYOUT } from '@core/stores/editorStore';
import { extractFountainPluginData, pluginDataFountainBlock } from '@core/utils/pluginData';
import type { PluginDocumentData } from '@core/stores/pluginDataStore';
import { PLUGIN_ID, compactData, isEmptyData, readData, type BreakdownData } from '../../production/src/model';
import { normHeading } from '../../production/src/anchors';

/** Where one scene sits in the file's lines: its heading line, and the line after its last. */
export interface SceneSpan { start: number; end: number }

export interface LoadedScript {
  /** The whole file as read. */
  raw: string;
  /** A short fingerprint of the file; edits to the script text must name it. */
  version: string;
  /** The script without the plugin-data block. */
  body: string;
  lines: string[];
  pluginData: PluginDocumentData;
  data: BreakdownData;
  scenes: ReportScene[];
  /** One per scene, or null when the text and the parser disagree on where the scenes are. */
  spans: SceneSpan[] | null;
  title: string;
}

export const versionOf = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 12);

const HEADING = /^(INT\.|EXT\.|EST\.|INT\.\/EXT\.|I\/E\.)/;

/** The heading a line would make, as the parser reads it; null when it is not one. */
export function headingOfLine(line: string): string | null {
  const t = line.trim();
  if (t.startsWith('.') && t.length > 1 && t[1] !== '.') return t.slice(1).trim();
  if (HEADING.test(t.toUpperCase())) return t;
  return null;
}

/** A heading as the scene list compares it: no scene number (#12#), spacing and case evened out. */
const comparable = (h: string) => normHeading(h.replace(/\s*#[^#]*#\s*$/, ''));

/** Line numbers of the scene headings: not in boneyard, not on the title page. */
function headingLines(lines: string[]): number[] {
  const out: number[] = [];
  let inBoneyard = false;
  // A title page is key: value lines at the very top, ended by a blank line.
  let i = 0;
  if (/^[A-Za-z][A-Za-z ]*:/.test(lines[0] ?? '')) {
    while (i < lines.length && lines[i].trim() !== '') i++;
  }
  for (; i < lines.length; i++) {
    let line = lines[i];
    if (inBoneyard) {
      const close = line.indexOf('*/');
      if (close < 0) continue;
      inBoneyard = false;
      line = line.slice(close + 2);
    }
    const open = line.indexOf('/*');
    if (open >= 0 && line.indexOf('*/', open) < 0) { inBoneyard = true; line = line.slice(0, open); }
    if (headingOfLine(line) !== null) out.push(i);
  }
  return out;
}

/** The scenes' spans in the text, checked heading by heading against the parser's scenes. */
export function sceneSpans(lines: string[], scenes: ReportScene[]): SceneSpan[] | null {
  const at = headingLines(lines);
  if (at.length !== scenes.length) return null;
  for (let k = 0; k < at.length; k++) {
    if (comparable(headingOfLine(lines[at[k]]) ?? '') !== comparable(scenes[k].heading)) return null;
  }
  let last = lines.length;
  while (last > 0 && lines[last - 1].trim() === '') last--;
  return at.map((start, k) => ({ start, end: at[k + 1] ?? last }));
}

export function readScriptText(raw: string): LoadedScript {
  const text = raw.replace(/\r\n?/g, '\n');
  const { text: body, data: pluginData } = extractFountainPluginData(text);
  const doc = parseFountain(body);
  const scenes = collectReportScenes(doc as Parameters<typeof collectReportScenes>[0], activeTimingOptions(DEFAULT_PAGE_LAYOUT));
  const lines = body.split('\n');
  const title = /^Title:\s*(.+)$/im.exec(body.split(/\n\s*\n/)[0] ?? '')?.[1]?.trim() ?? '';
  return {
    raw, version: versionOf(raw), body, lines, pluginData,
    data: readData(pluginData[PLUGIN_ID]), scenes, spans: sceneSpans(lines, scenes), title,
  };
}

/** The file's text with this body and breakdown; other plugins' data kept as it was. */
export function composeScript(body: string, pluginData: PluginDocumentData, data: BreakdownData, crlf = false): string {
  const all: PluginDocumentData = { ...pluginData };
  const compact = compactData(data);
  if (isEmptyData(compact)) delete all[PLUGIN_ID];
  else all[PLUGIN_ID] = compact;
  const block = pluginDataFountainBlock(all);
  const text = body.replace(/\s+$/, '') + '\n' + (block ? `\n${block}\n` : '');
  return crlf ? text.replace(/\n/g, '\r\n') : text;
}

/** The scene's text as written, heading included. */
export function sceneText(s: LoadedScript, index: number): string {
  if (!s.spans) throw new Error('Could not line up the scenes in this file with the scene list.');
  const span = s.spans[index];
  return s.lines.slice(span.start, span.end).join('\n').replace(/\s+$/, '');
}

/**
 * The body with one scene's lines replaced (or, with `insertAfter`, new lines
 * added after that scene — -1 for before the first scene).
 */
export function editBody(s: LoadedScript, edit: { replace: number } | { insertAfter: number }, text: string): string {
  if (!s.spans) throw new Error('Could not line up the scenes in this file with the scene list, so scenes cannot be edited here. Edit the file directly, or open it in RJJ Draft.');
  const fresh = text.replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, '').split('\n');
  const lines = [...s.lines];
  if ('replace' in edit) {
    const span = s.spans[edit.replace];
    // Keep one blank line before the next scene.
    const next = edit.replace + 1 < s.spans.length;
    lines.splice(span.start, span.end - span.start, ...fresh, ...(next ? [''] : []));
  } else {
    const at = edit.insertAfter < 0 ? (s.spans[0]?.start ?? lines.length) : s.spans[edit.insertAfter].end;
    const before = at > 0 && lines[at - 1]?.trim() !== '' ? [''] : [];
    lines.splice(at, 0, ...before, ...fresh, '');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}
