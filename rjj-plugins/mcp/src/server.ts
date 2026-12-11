/**
 * RJJ Draft MCP server: lets Hermes, Claude or any MCP client read and edit
 * the .fountain scripts in one project folder, and their production
 * breakdown, the way RJJ Draft itself keeps them.
 *
 *   node rjj-draft-mcp.mjs --project "D:\Projects\RJJ_Film"
 *
 * (or set RJJ_DRAFT_PROJECT). Talks MCP over stdin/stdout; logs go to stderr.
 */
import './shim';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { existsSync, statSync } from 'node:fs';
import {
  ANIMATION_METHODS, ASSET_KINDS, ASSET_STATUSES, ELEMENT_METHODS, SCENE_METHODS,
} from '../../production/src/model';
import { Project } from './project';
import * as ops from './ops';

const VERSION = '0.1.0';

function projectFolder(): string {
  const args = process.argv.slice(2);
  const at = args.indexOf('--project');
  const folder = (at >= 0 ? args[at + 1] : undefined) ?? process.env.RJJ_DRAFT_PROJECT;
  if (!folder) {
    console.error('rjj-draft-mcp: name the project folder: --project "D:\\Projects\\RJJ_Film" (or set RJJ_DRAFT_PROJECT).');
    process.exit(2);
  }
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    console.error(`rjj-draft-mcp: no folder ${folder}`);
    process.exit(2);
  }
  return folder;
}

const ids = <T extends ReadonlyArray<{ id: string }>>(list: T) => list.map((x) => x.id) as [T[number]['id'], ...T[number]['id'][]];

const script = z.string().describe('The script, as list_scripts names it (e.g. "RJJ_Short.fountain" or "scripts/ep01.fountain").');
const scene = z.string().describe('Scene number as printed ("12", "12A"), or the full heading when unnumbered.');
const version = z.string().describe('The version from get_outline or get_scene. If the file changed since, the edit is refused: read again and redo it.');

export function createServer(project: Project): McpServer {
  const server = new McpServer({ name: 'rjj-draft', version: VERSION }, {
    instructions: [
      `RJJ Draft scripts in ${project.root}. Fountain format.`,
      'Start with list_scripts, then get_outline. Read a scene with get_scene before replacing it, and pass its version back.',
      'Tag production elements (props, vehicles, VFX, 3D assets, sounds) with tag_element using the words exactly as the scene has them;',
      'set how they are made with set_element and how scenes are shot with set_scene. RJJ Draft shows the highlights when it next opens or reloads the file.',
      'Never write the "/* OpenDraft plugin data" block yourself — it holds the breakdown and is kept for you. Every write keeps a backup.',
    ].join(' '),
  });

  const run = (fn: () => Promise<string> | string) => async () => {
    try {
      return { content: [{ type: 'text' as const, text: await fn() }] };
    } catch (err) {
      return { isError: true, content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }] };
    }
  };
  const read = { readOnlyHint: true, openWorldHint: false };
  const edit = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool('list_scripts', {
    title: 'List scripts', description: 'The .fountain scripts in the project folder.', annotations: read,
  }, run(() => ops.listScripts(project)));

  server.registerTool('get_outline', {
    title: 'Script outline',
    description: 'Every scene: number, heading, page length, who speaks, how it is shot and what is tagged in it. Also gives the version to pass to scene edits.',
    inputSchema: { script }, annotations: read,
  }, ({ script: s }) => run(() => ops.outline(project, s))());

  server.registerTool('get_scene', {
    title: 'Read a scene',
    description: 'One scene as Fountain text, with its breakdown (shooting method, ADR, tagged elements) and the version for editing it.',
    inputSchema: { script, scene }, annotations: read,
  }, ({ script: s, scene: sc }) => run(() => ops.getScene(project, s, sc))());

  server.registerTool('get_breakdown', {
    title: 'Production breakdown',
    description: 'All tagged elements with their category, method, animation, asset type and status and the scenes they are in; scene shooting decisions; and anything RJJ Draft lists for review.',
    inputSchema: { script }, annotations: read,
  }, ({ script: s }) => run(() => ops.breakdown(project, s))());

  server.registerTool('get_report', {
    title: 'Breakdown report',
    description: 'A report as RJJ Draft prints it, as a table: vfx (VFX breakdown by scene), assets (3D asset list), sound (sound spotting), capture (mocap / capture list).',
    inputSchema: { script, report: z.enum(ops.REPORTS) }, annotations: read,
  }, ({ script: s, report }) => run(() => ops.report(project, s, report))());

  server.registerTool('suggest_elements', {
    title: 'Suggest elements to tag',
    description: 'Words in the script that look like VFX or sound elements and are not tagged yet, with a suggested category. For one scene, or the whole script.',
    inputSchema: { script, scene: scene.optional() }, annotations: read,
  }, ({ script: s, scene: sc }) => run(() => ops.suggest(project, s, sc))());

  server.registerTool('list_options', {
    title: 'Breakdown options', description: 'The values scene methods, element methods, animation, asset status, asset type and tag categories can take.', annotations: read,
  }, run(() => ops.vocabulary()));

  server.registerTool('replace_scene', {
    title: 'Replace a scene',
    description: 'Replaces one scene\'s Fountain text, heading included. Read it with get_scene first and pass its version. The text may hold more than one scene (to split it). The previous file is backed up.',
    inputSchema: { script, scene, text: z.string().describe('The scene in Fountain, starting with its heading.'), version },
    annotations: { ...edit, idempotentHint: false },
  }, ({ script: s, scene: sc, text, version: v }) => run(() => ops.replaceScene(project, s, sc, text, v))());

  server.registerTool('insert_scene', {
    title: 'Add a scene',
    description: 'Adds a new scene after the given scene ("0" for before the first). Pass the version from get_outline. The previous file is backed up.',
    inputSchema: { script, after: z.string().describe('Scene number to add after, or "0" for the start.'), text: z.string().describe('The new scene in Fountain, starting with its heading.'), version },
    annotations: { ...edit, idempotentHint: false },
  }, ({ script: s, after, text, version: v }) => run(() => ops.insertScene(project, s, after, text, v))());

  server.registerTool('tag_element', {
    title: 'Tag an element',
    description: 'Tags words in a scene as a production element, as highlighting them in RJJ Draft does. Tags with the same name and category are one element (one asset) across scenes. RJJ Draft highlights them when it next opens or reloads the file.',
    inputSchema: {
      script, scene,
      words: z.string().describe('The words as they appear in the scene (whole words, any case), e.g. "flying car".'),
      category: z.string().describe('Tag category, e.g. Props, Vehicles, Visual Effects, 3D Asset, Sound, Foley, Ambience, Cast. See list_options.'),
      name: z.string().optional().describe('The element\'s name when it differs from the words (e.g. words "her car", name "Anil\'s Car").'),
      occurrence: z.number().int().min(1).optional().describe('Which match in the scene, when the words appear more than once (1 = first).'),
      notes: z.string().optional(),
    },
    annotations: edit,
  }, ({ script: s, scene: sc, words, category, name, occurrence, notes }) => run(() => ops.tagElement(project, s, sc, words, category, { name, occurrence, notes }))());

  server.registerTool('set_element', {
    title: 'Set how an element is made',
    description: 'For a tagged element: its method (practical, CG …), how it is animated, its 3D asset status, file and Kitsu asset type. Only the fields given change; "" clears method, animation or asset type.',
    inputSchema: {
      script,
      element: z.string().describe('The tag\'s name.'),
      category: z.string().optional().describe('Its category, when two tags share the name.'),
      method: z.enum(['', ...ids(ELEMENT_METHODS)]).optional(),
      animation: z.enum(['', ...ids(ANIMATION_METHODS)]).optional(),
      status: z.enum(ids(ASSET_STATUSES)).optional(),
      file: z.string().optional().describe('Path or name of the asset file (.usd, .abc, .hip, .uasset …).'),
      asset_type: z.enum(['', ...ids(ASSET_KINDS)]).optional(),
    },
    annotations: edit,
  }, ({ script: s, element, category, ...change }) => run(() => ops.setElement(project, s, element, category, change))());

  server.registerTool('set_scene', {
    title: 'Set how a scene is shot',
    description: 'Sets a scene\'s shooting methods (replacing the ones it has) and/or whether its dialogue needs ADR (null = follow the suggestion).',
    inputSchema: {
      script, scene,
      methods: z.array(z.enum(ids(SCENE_METHODS))).optional(),
      adr: z.boolean().nullable().optional(),
    },
    annotations: edit,
  }, ({ script: s, scene: sc, methods, adr }) => run(() => ops.setScene(project, s, sc, { methods, adr }))());

  server.registerTool('set_production_type', {
    title: 'Live action or full CG',
    description: 'Whether the film is live action or full CG. Full CG makes every scene read as Full CG and every 3D Asset a CG model unless set otherwise.',
    inputSchema: { script, type: z.enum(['live', 'full-cg']) },
    annotations: edit,
  }, ({ script: s, type }) => run(() => ops.setProduction(project, s, type))());

  return server;
}

async function main() {
  const project = new Project(projectFolder());
  const server = createServer(project);
  await server.connect(new StdioServerTransport());
  console.error(`rjj-draft-mcp ${VERSION}: serving ${project.root}`);
}

if (!process.env.VITEST) main().catch((err) => {
  console.error('rjj-draft-mcp failed:', err);
  process.exit(1);
});
