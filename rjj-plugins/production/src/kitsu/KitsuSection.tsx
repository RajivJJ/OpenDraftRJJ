import { useState } from 'react';
import type { Editor } from '@tiptap/core';
import Select from '@core/components/Select';
import { openExternal } from '@core/services/platform';
import type { BreakdownData, Script } from '../model';
import { KitsuClient, KitsuError, webRoot, type KitsuProject } from './client';
import { rememberKinds, type SendPlan } from './plan';
import { plan as makePlan, readProduction, send, type Production, type SendResult } from './send';

/** One connection for the whole session: the token stays in memory, never on disk. */
let session: { client: KitsuClient; projects: KitsuProject[] } | null = null;

const store = {
  get: (k: string, d: string) => { try { return localStorage.getItem(`rjjp:kitsu:${k}`) ?? d; } catch { return d; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`rjjp:kitsu:${k}`, v); } catch { /* storage off */ } },
};

const ACTION_LABEL = { create: 'new', update: 'update', same: 'no change' } as const;

export default function KitsuSection({ editor, script, update }: {
  editor: Editor;
  script: Script;
  update: (change: (d: BreakdownData) => void) => void;
}) {
  const [url, setUrl] = useState(() => store.get('url', 'http://localhost:8012'));
  const [email, setEmail] = useState(() => store.get('email', ''));
  const [password, setPassword] = useState('');
  const [, rerender] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string>('');
  const [prod, setProd] = useState<Production | null>(null);
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await fn(); } catch (err) {
      setError(err instanceof KitsuError ? err.message : String((err as Error)?.message ?? err));
      if (err instanceof KitsuError && (err.status === 401 || err.status === 422)) { session = null; rerender((n) => n + 1); }
    } finally { setBusy(null); }
  };

  const connect = () => run('Connecting…', async () => {
    const client = new KitsuClient(url);
    await client.login(email.trim(), password);
    setPassword('');
    store.set('url', url); store.set('email', email.trim());
    const projects = await client.projects();
    session = { client, projects };
    const remembered = projects.find((p) => p.name === script.data.kitsu?.production);
    setProjectId(remembered?.id ?? (projects.length === 1 ? projects[0].id : ''));
    setPlan(null); setResult(null);
  });

  const check = () => run('Reading the production…', async () => {
    const project = session!.projects.find((p) => p.id === projectId);
    if (!project) throw new Error('Choose a production first.');
    const p = await readProduction(session!.client, project);
    setProd(p);
    setPlan(makePlan(script, editor.getJSON(), p));
    setResult(null);
  });

  const doSend = () => run('Sending…', async () => {
    if (!prod || !plan) return;
    const r = await send(session!.client, prod, plan, (done, total) => setBusy(`Sending… ${done}/${total}`));
    update((d) => {
      d.kitsu = {
        production: prod.project.name,
        assets: { ...(d.kitsu?.production === prod.project.name ? d.kitsu.assets : {}), ...r.assetIds },
        sequences: { ...(d.kitsu?.production === prod.project.name ? d.kitsu.sequences : {}), ...r.sequenceIds },
      };
      rememberKinds(d, plan);
    });
    setResult(r);
    setPlan(null);
  });

  const open = () => prod && openExternal(`${webRoot(url)}/productions/${prod.project.id}/assets`).catch(() => {});

  if (!session) {
    return (
      <div className="rjjp-section rjjp-kitsu">
        <div className="rjjp-title">Kitsu</div>
        <input className="rjjp-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://localhost:8012" aria-label="Kitsu address" />
        <input className="rjjp-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Kitsu email" autoComplete="username" />
        <input className="rjjp-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" aria-label="Kitsu password"
          autoComplete="current-password" onKeyDown={(e) => { if (e.key === 'Enter') connect(); }} />
        <div className="rjjp-row">
          <button type="button" className="rjjp-btn" disabled={!!busy || !email || !password} onClick={connect}>{busy ?? 'Connect'}</button>
        </div>
        <div className="rjjp-hint">The password is used to log in and is not saved.</div>
        {error && <div className="rjjp-error">{error}</div>}
      </div>
    );
  }

  const counts = plan && {
    create: plan.sequences.filter((s) => s.action === 'create').length + plan.assets.filter((a) => a.action === 'create').length,
    update: plan.sequences.filter((s) => s.action === 'update').length + plan.assets.filter((a) => a.action === 'update').length,
  };

  return (
    <div className="rjjp-section rjjp-kitsu">
      <div className="rjjp-title">Kitsu</div>
      <div className="rjjp-row">
        <Select className="rjjp-select rjjp-grow" value={projectId} aria-label="Kitsu production"
          onChange={(e) => { setProjectId(e.target.value); setPlan(null); setResult(null); }}>
          <option value="">Choose a production…</option>
          {session.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <button type="button" className="rjjp-btn" onClick={() => { session = null; setProd(null); setPlan(null); rerender((n) => n + 1); }}>Log out</button>
      </div>
      <div className="rjjp-row">
        <button type="button" className="rjjp-btn" disabled={!!busy || !projectId} onClick={check}>{busy && !plan ? busy : 'Check what will be sent'}</button>
      </div>

      {plan && counts && (
        <div className="rjjp-plan">
          <div>
            {counts.create || counts.update
              ? <><b>{counts.create}</b> new, <b>{counts.update}</b> to update</>
              : 'Kitsu is up to date with this script.'}
          </div>
          {plan.missingTypes.length > 0 && (
            <div className="rjjp-error">The production has no {plan.missingTypes.join(', ')} asset type. Add it in Kitsu (production settings), then check again.</div>
          )}
          <div className="rjjp-plan-list">
            {plan.sequences.map((s) => (
              <div key={s.code} className="rjjp-row"><span className="rjjp-grow">{s.code} · {s.title}</span><span className={`rjjp-badge ${s.action}`}>{ACTION_LABEL[s.action]}</span></div>
            ))}
            {plan.assets.map((a) => (
              <div key={a.tag.id} className="rjjp-row"><span className="rjjp-grow">{a.name} <span className="rjjp-hint">· {a.kitsuType}</span></span><span className={`rjjp-badge ${a.action}`}>{ACTION_LABEL[a.action]}</span></div>
            ))}
          </div>
          <div className="rjjp-hint">New assets get Kitsu tasks set from their build status. Assets already in Kitsu keep their task statuses there.</div>
          {(counts.create > 0 || counts.update > 0) && (
            <div className="rjjp-row"><button type="button" className="rjjp-btn rjjp-primary" disabled={!!busy} onClick={doSend}>{busy ?? `Send to ${prod?.project.name}`}</button></div>
          )}
        </div>
      )}

      {result && (
        <div className="rjjp-plan">
          <div>Sent: {result.created.sequences} sequences and {result.created.assets} assets created, {result.updated.sequences + result.updated.assets} updated.</div>
          {result.errors.map((e) => <div key={e} className="rjjp-error">{e}</div>)}
          <div className="rjjp-row"><button type="button" className="rjjp-btn" onClick={open}>Open in Kitsu</button></div>
        </div>
      )}
      {error && <div className="rjjp-error">{error}</div>}
    </div>
  );
}
