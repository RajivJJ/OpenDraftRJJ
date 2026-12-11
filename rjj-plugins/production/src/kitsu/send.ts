/**
 * Reads the production from Kitsu, plans the send, and carries it out.
 *
 * New assets get a task for each of the production's asset steps, set from
 * their build status in RJJ Draft. Assets already in Kitsu keep their task
 * statuses: once they are there, Kitsu is where progress is tracked, and a
 * send only updates their name and description.
 */
import type { JSONContent } from '@tiptap/core';
import type { Script } from '../model';
import { planSend, stepStates, type KitsuSnapshot, type SendPlan, type StepState } from './plan';
import type { KitsuClient, KitsuProject, KitsuTaskStatus } from './client';

export interface Production {
  project: KitsuProject;
  snapshot: KitsuSnapshot;
  /** The production's asset steps, in order. */
  steps: Array<{ id: string; name: string }>;
  /** Kitsu status for todo / wip / done, among those the production uses. */
  statuses: Partial<Record<StepState, string>>;
}

export async function readProduction(client: KitsuClient, project: KitsuProject): Promise<Production> {
  const [types, statuses, assetTypes, assets, sequences] = await Promise.all([
    client.taskTypes(), client.taskStatuses(), client.assetTypes(), client.assets(project.id), client.sequences(project.id),
  ]);
  const inProject = new Set(project.task_types);
  const steps = types
    .filter((t) => t.for_entity === 'Asset' && inProject.has(t.id))
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99) || a.name.localeCompare(b.name))
    .map((t) => ({ id: t.id, name: t.name }));
  const projectStatuses = new Set(project.task_statuses);
  const pick = (test: (s: KitsuTaskStatus) => boolean) => statuses.find((s) => projectStatuses.has(s.id) && test(s))?.id;
  const typeIds = new Set(project.asset_types);
  return {
    project,
    steps,
    statuses: {
      todo: pick((s) => s.short_name.toLowerCase() === 'todo'),
      wip: pick((s) => s.short_name.toLowerCase() === 'wip'),
      done: pick((s) => s.is_done) ?? pick((s) => s.short_name.toLowerCase() === 'done'),
    },
    snapshot: {
      // Only the asset types this production uses.
      assetTypes: Object.fromEntries(assetTypes.filter((t) => typeIds.size === 0 || typeIds.has(t.id)).map((t) => [t.name, t.id])),
      assets: assets.map((a) => ({ id: a.id, name: a.name, typeId: a.entity_type_id, description: a.description ?? '' })),
      sequences: sequences.map((s) => ({ id: s.id, name: s.name, description: s.description ?? '' })),
    },
  };
}

export const plan = (script: Script, doc: JSONContent, prod: Production) =>
  planSend(script, doc, prod.snapshot, { assets: script.data.kitsu?.assets ?? {}, sequences: script.data.kitsu?.sequences ?? {} });

export interface SendResult {
  created: { sequences: number; assets: number };
  updated: { sequences: number; assets: number };
  /** Kitsu ids to remember, so the next send updates the same items. */
  assetIds: Record<string, string>;
  sequenceIds: Record<string, string>;
  /** What failed, one line each; the rest was still sent. */
  errors: string[];
}

export async function send(client: KitsuClient, prod: Production, p: SendPlan, onProgress?: (done: number, total: number) => void): Promise<SendResult> {
  const pid = prod.project.id;
  const result: SendResult = { created: { sequences: 0, assets: 0 }, updated: { sequences: 0, assets: 0 }, assetIds: {}, sequenceIds: {}, errors: [] };
  const total = p.sequences.filter((s) => s.action !== 'same').length + p.assets.filter((a) => a.action !== 'same').length;
  let done = 0;
  const tick = () => onProgress?.(++done, total);

  for (const sq of p.sequences) {
    try {
      if (sq.action === 'create') {
        const made = await client.newSequence(pid, sq.code, sq.title);
        result.sequenceIds[sq.code] = made.id;
        result.created.sequences++;
        tick();
      } else {
        result.sequenceIds[sq.code] = sq.id!;
        if (sq.action === 'update') { await client.updateEntity(sq.id!, { description: sq.title }); result.updated.sequences++; tick(); }
      }
    } catch (err) { result.errors.push(`${sq.code}: ${(err as Error).message}`); }
  }

  const created: Array<{ id: string; status: SendPlan['assets'][number]['status']; name: string }> = [];
  for (const a of p.assets) {
    try {
      if (a.action === 'create') {
        const made = await client.newAsset(pid, prod.snapshot.assetTypes[a.kitsuType], a.name, a.description);
        result.assetIds[a.tag.id] = made.id;
        created.push({ id: made.id, status: a.status, name: a.name });
        result.created.assets++;
        tick();
      } else {
        result.assetIds[a.tag.id] = a.id!;
        if (a.action === 'update') { await client.updateEntity(a.id!, { name: a.name, description: a.description }); result.updated.assets++; tick(); }
      }
    } catch (err) { result.errors.push(`${a.name}: ${(err as Error).message}`); }
  }

  // Tasks for the new assets, one call per step, then each set from its build status.
  if (created.length && prod.steps.length) {
    for (const step of prod.steps) {
      try { await client.createAssetTasks(pid, step.id, created.map((c) => c.id)); }
      catch (err) { result.errors.push(`Creating ${step.name} tasks: ${(err as Error).message}`); }
    }
    for (const c of created) {
      const states = stepStates(c.status, prod.steps);
      if (Object.values(states).every((s) => s === 'todo')) continue; // new tasks start as todo
      try {
        const tasks = await client.assetTasks(c.id);
        for (const t of tasks) {
          const want = states[t.task_type_id];
          const statusId = want && prod.statuses[want];
          if (statusId && statusId !== t.task_status_id) await client.setTaskStatus(t.id, statusId, 'Status carried over from RJJ Draft.');
        }
      } catch (err) { result.errors.push(`${c.name} statuses: ${(err as Error).message}`); }
    }
  }
  return result;
}
