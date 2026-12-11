/**
 * Sends the sample script to a real Kitsu and checks what arrived. Runs only
 * when KITSU_TEST_URL is set (with KITSU_TEST_EMAIL / KITSU_TEST_PASSWORD),
 * against a throwaway production it creates.
 */
import { describe, expect, it } from 'vitest';
import { KitsuClient, type KitsuProject } from './client';
import { plan, readProduction, send } from './send';
import { SAMPLE, sampleScript } from './fixture';
import { rememberKinds } from './plan';

const URL = process.env.KITSU_TEST_URL;

describe.skipIf(!URL)('Send to Kitsu, live', () => {
  it('creates sequences, assets and tasks with statuses; a second send changes nothing', async () => {
    const client = new KitsuClient(URL!, (u, o) => fetch(u, o));
    await client.login(process.env.KITSU_TEST_EMAIL ?? 'admin@example.com', process.env.KITSU_TEST_PASSWORD ?? 'mysecretpassword');

    // A fresh production set up like the real one.
    const [types, statuses, assetTypes] = await Promise.all([client.taskTypes(), client.taskStatuses(), client.assetTypes()]);
    const statusList = await client.call<Array<{ id: string; name: string }>>('GET', '/data/project-status');
    const proj = await client.call<KitsuProject>('POST', '/data/projects', {
      name: `RJJ Live Test ${Date.now()}`, production_type: 'short', production_style: '3d',
      project_status_id: statusList.find((s) => s.name === 'Open')?.id,
    });
    for (const n of ['Modeling', 'Shading', 'Rigging']) {
      await client.call('POST', `/data/projects/${proj.id}/settings/task-types`, { task_type_id: types.find((t) => t.name === n && t.for_entity === 'Asset')!.id });
    }
    for (const s of ['todo', 'wip', 'wfa', 'retake', 'done']) {
      await client.call('POST', `/data/projects/${proj.id}/settings/task-status`, { task_status_id: statuses.find((x) => x.short_name === s)!.id });
    }
    for (const a of ['Character', 'Environment', 'Prop', 'FX']) {
      await client.call('POST', `/data/projects/${proj.id}/settings/asset-types`, { asset_type_id: assetTypes.find((x) => x.name === a)!.id });
    }
    const project = (await client.projects()).find((p) => p.id === proj.id)!;

    const script = sampleScript();
    const prod = await readProduction(client, project);
    expect(prod.steps.map((s) => s.name)).toEqual(['Modeling', 'Shading', 'Rigging']);
    const result = await send(client, prod, plan(script, SAMPLE, prod));
    expect(result.errors).toEqual([]);
    expect(result.created).toEqual({ sequences: 2, assets: 3 });

    const seqs = await client.sequences(project.id);
    expect(seqs.map((s) => [s.name, s.description]).sort()).toEqual([['SQ010', 'The Commute'], ['SQ020', 'Server City']]);
    const assets = await client.assets(project.id);
    const byName = Object.fromEntries(assets.map((a) => [a.name, a]));
    expect(Object.keys(byName).sort()).toEqual(['CHR_Anil', 'ENV_Anils_Car', 'ENV_Server_City']);
    expect(byName.CHR_Anil.entity_type_id).toBe(assetTypes.find((x) => x.name === 'Character')!.id);

    // Anil is "rigging": Modeling and Shading done, Rigging in progress.
    const short = Object.fromEntries(statuses.map((s) => [s.id, s.short_name]));
    const name = Object.fromEntries(types.map((t) => [t.id, t.name]));
    const anilTasks = await client.assetTasks(byName.CHR_Anil.id);
    expect(Object.fromEntries(anilTasks.map((t) => [name[t.task_type_id], short[t.task_status_id]]))).toEqual({ Modeling: 'done', Shading: 'done', Rigging: 'wip' });
    const cityTasks = await client.assetTasks(byName.ENV_Server_City.id);
    expect(Object.fromEntries(cityTasks.map((t) => [name[t.task_type_id], short[t.task_status_id]]))).toEqual({ Modeling: 'wip', Shading: 'todo', Rigging: 'todo' });

    // Sent again with the ids remembered: nothing to do.
    script.data.kitsu = { production: project.name, assets: result.assetIds, sequences: result.sequenceIds };
    const again = plan(script, SAMPLE, await readProduction(client, project));
    expect(again.sequences.every((s) => s.action === 'same')).toBe(true);
    expect(again.assets.every((a) => a.action === 'same')).toBe(true);

    // Renamed in RJJ Draft: the same Kitsu asset is renamed, not duplicated.
    rememberKinds(script.data, again);
    script.tags[0].name = 'Anil Kumar';
    const renamed = await send(client, await readProduction(client, project), plan(script, SAMPLE, await readProduction(client, project)));
    expect(renamed.created.assets).toBe(0);
    expect(renamed.updated.assets).toBe(1);
    expect((await client.assets(project.id)).map((a) => a.name).sort()).toEqual(['CHR_Anil_Kumar', 'ENV_Anils_Car', 'ENV_Server_City']);
  }, 60000);
});
