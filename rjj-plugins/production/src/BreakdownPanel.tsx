import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { useEditorStore } from '@core/stores/editorStore';
import { pluginRegistry } from '@core/plugins/registry';
import { showToast } from '@core/components/Toast';
// Core's own dropdown: a native <select> list is drawn by Windows in the
// system's colours and comes out blank in the dark theme (core issue #138).
import Select from '@core/components/Select';
import {
  ANIMATION_METHODS, ASSET_KINDS, ASSET_STATUSES, ELEMENT_METHODS, PLUGIN_ID, PRODUCTION_TYPES, SCENE_METHODS,
  adrSuggested, animatable, assetKind, elementEntry, elementMethod, formatPages, missingExtraCategories, needsAsset, sceneEntry, sceneKey,
  sceneMethods, sceneTags, suggestionsFor, summarize,
  type AnimationMethod, type AssetKind, type AssetStatus, type BreakdownData, type ElementEntry, type ElementMethod, type ProductionType,
  type ReviewItem, type SceneMethod, type Script, type Suggestion,
} from './model';
import { addCategories, findInScene, goToScene, readScript, sceneAtCursor, tagSelectionWith, tagWords, writeData } from './script';
import { normHeading } from './anchors';
import KitsuSection from './kitsu/KitsuSection';
import './panel.css';

/** Re-reads the script after edits settle, and whenever tags or plugin data change. */
function useScript(editor: Editor | null): Script | null {
  const [script, setScript] = useState<Script | null>(() => (editor ? readScript(editor.getJSON()) : null));
  const tags = useEditorStore((s) => s.tags);
  const categories = useEditorStore((s) => s.tagCategories);
  const layout = useEditorStore((s) => s.pageLayout);

  const refresh = useCallback(() => {
    if (editor && !editor.isDestroyed) setScript(readScript(editor.getJSON()));
  }, [editor]);

  useEffect(refresh, [refresh, tags, categories, layout]);

  useEffect(() => {
    if (!editor) return;
    let timer: number | undefined;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(refresh, 300); };
    editor.on('update', later);
    const unsub = pluginRegistry.subscribeDocumentData(refresh);
    return () => { window.clearTimeout(timer); editor.off('update', later); unsub(); };
  }, [editor, refresh]);

  return script;
}

/** The scene the cursor is in, kept current as it moves. */
function useCursorScene(editor: Editor | null, script: Script | null): number {
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (!editor || !script) return;
    const read = () => setIndex(sceneAtCursor(editor, script.scenes)?.index ?? -1);
    read();
    editor.on('selectionUpdate', read);
    return () => { editor.off('selectionUpdate', read); };
  }, [editor, script]);
  return index;
}

export default function BreakdownPanel({ editor }: { editor: Editor | null }) {
  const script = useScript(editor);
  const cursorScene = useCursorScene(editor, script);
  const [follow, setFollow] = useState(true);
  const [picked, setPicked] = useState(0);
  const castNames = useEditorStore((s) => s.characterProfiles).map((p) => p.name);

  const sceneIndex = follow && cursorScene >= 0 ? cursorScene : picked;
  const scene = script?.scenes[sceneIndex] ?? script?.scenes[0] ?? null;
  const summary = useMemo(() => (script ? summarize(script) : null), [script]);

  const update = useCallback((change: (d: BreakdownData) => void) => {
    if (!script) return;
    const next: BreakdownData = structuredClone(script.data);
    change(next);
    try { writeData(next); } catch (err) { showToast(String((err as Error).message ?? err), 'error'); }
  }, [script]);

  if (!editor || !script || !summary) return <div className="rjjp"><div className="rjjp-empty">Open a script to break it down.</div></div>;

  const missing = missingExtraCategories(script.categories);
  const entry = scene ? sceneEntry(script.data, scene) : null;
  const tags = scene ? sceneTags(script, scene) : [];
  const suggestions = scene ? suggestionsFor(script, scene, castNames) : [];
  const catOf = (id: string) => script.categories.find((c) => c.id === id);

  const fullCg = script.data.production === 'full-cg';
  const methodsNow = scene ? sceneMethods(script.data, scene) : [];

  const toggleMethod = (m: SceneMethod) => scene && update((d) => {
    const key = sceneKey(scene);
    const cur = d.scenes[key] ?? { methods: [], adr: null };
    // Start from what the scene shows — a full-CG film's default included —
    // and mark the result as the writer's own.
    const shown = sceneMethods(d, scene);
    const methods = shown.includes(m) ? shown.filter((x) => x !== m) : [...shown, m];
    d.scenes[key] = { ...cur, methods, set: true };
  });

  const setProduction = (p: ProductionType) => update((d) => { d.production = p; });

  const setAdr = (value: string) => scene && update((d) => {
    const key = sceneKey(scene);
    const cur = d.scenes[key] ?? { methods: [], adr: null };
    d.scenes[key] = { ...cur, adr: value === 'auto' ? null : value === 'yes' };
  });

  const setElement = (tagId: string, change: Partial<ElementEntry>) => update((d) => {
    d.elements[tagId] = { ...elementEntry(d, tagId), ...change };
  });

  const accept = (s: Suggestion) => {
    if (!scene) return;
    const range = findInScene(editor.state.doc, scene, script.scenes[scene.index + 1], s.text);
    if (!range) { showToast(`Could not find “${s.text}” in this scene.`, 'error'); return; }
    const tagId = tagWords(editor, range, s.category, scene.index);
    if (!tagId) { showToast('Could not tag that text.', 'error'); return; }
    if (s.method) setElement(tagId, { method: s.method });
  };

  const choose = (i: number) => {
    setPicked(i);
    setFollow(false);
    const target = script.scenes[i];
    if (target) goToScene(editor, target);
  };

  const adrAuto = scene ? adrSuggested(script, scene) : false;

  const dismiss = (item: ReviewItem) => update((d) => {
    d.review = d.review.filter((r) => r.id !== item.id);
    if (item.kind === 'scene') delete d.scenes[item.ref];
  });

  const retag = (item: ReviewItem) => {
    if (!tagSelectionWith(editor, item.ref)) { showToast('Select the words in the script first, then press Tag selection.', 'info'); return; }
    update((d) => { d.review = d.review.filter((r) => r.id !== item.id); });
  };

  const applyHere = (item: ReviewItem) => scene && update((d) => {
    const entry = d.scenes[item.ref];
    if (entry) d.scenes[sceneKey(scene)] = { methods: entry.methods, adr: entry.adr };
    delete d.scenes[item.ref];
    d.review = d.review.filter((r) => r.id !== item.id);
  });

  const findHeading = (heading: string) => {
    const target = script.scenes.find((s) => normHeading(s.heading) === heading);
    if (target) choose(target.index);
    else showToast(`No scene is headed ${heading} now.`, 'info');
  };
  const tagName = (id: string) => { const t = script.tags.find((x) => x.id === id); return t ? (t.name || t.text) : id; };

  return (
    <div className="rjjp">
      <div className="rjjp-header">VFX Breakdown</div>
      <div className="rjjp-body">
        <div className="rjjp-tiles">
          <Tile value={summary.scenes} label="Scenes" />
          <Tile value={formatPages(summary.eighths)} label="Pages" />
          <Tile value={summary.vfxScenes} label="VFX scenes" />
          {fullCg
            ? <Tile value={summary.captureScenes} label="Capture scenes" />
            : <Tile value={summary.screenScenes} label="Screen stage" />}
          <Tile value={summary.adrScenes} label="ADR" />
          <Tile value={`${summary.assetsApproved}/${summary.assets}`} label="Assets approved" />
        </div>

        <div className="rjjp-row rjjp-production">
          <span>This film is</span>
          <div className="rjjp-chips">
            {PRODUCTION_TYPES.map((p) => (
              <button key={p.id} type="button" aria-pressed={script.data.production === p.id}
                className={`rjjp-chip${script.data.production === p.id ? ' on' : ''}`} onClick={() => setProduction(p.id)}
                title={p.id === 'full-cg' ? 'Every scene is Full CG and every 3D Asset a CG model, unless you set otherwise' : 'Scenes and elements start with no method'}>
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {missing.length > 0 && (
          <div className="rjjp-note">
            Adds the {missing.map((c) => c.name).join(', ')} {missing.length === 1 ? 'category' : 'categories'} to this script's tags.
            <button type="button" className="rjjp-btn" onClick={() => addCategories(missing)}>Add</button>
          </div>
        )}

        {script.data.review.length > 0 && (
          <div className="rjjp-section rjjp-review">
            <div className="rjjp-title">Needs review · {script.data.review.length}</div>
            <div className="rjjp-hint">The script changed outside RJJ Draft and these could not be matched again.</div>
            {script.data.review.map((item) => (
              <div key={item.id} className="rjjp-element">
                {item.kind === 'tag' ? (
                  <>
                    <div><b>{tagName(item.ref)}</b> <span className="rjjp-hint">· “{item.detail}” not found in {item.heading || 'its scene'}</span></div>
                    <div className="rjjp-row">
                      {item.heading && <button type="button" className="rjjp-btn" onClick={() => findHeading(item.heading)}>Go to scene</button>}
                      <button type="button" className="rjjp-btn" onClick={() => retag(item)} title="Highlight the selected words with this tag">Tag selection</button>
                      <button type="button" className="rjjp-btn" onClick={() => dismiss(item)}>Dismiss</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div><b>{item.detail || 'Scene decisions'}</b> <span className="rjjp-hint">· scene {item.heading || ''} not found</span></div>
                    <div className="rjjp-row">
                      {scene && <button type="button" className="rjjp-btn" onClick={() => applyHere(item)} title={`Apply to ${scene.heading}`}>Apply to this scene</button>}
                      <button type="button" className="rjjp-btn" onClick={() => dismiss(item)}>Dismiss</button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {script.scenes.length === 0 ? (
          <div className="rjjp-empty">No scenes yet. Start one with INT. or EXT.</div>
        ) : scene && entry && (
          <>
            <div className="rjjp-section">
              <div className="rjjp-row">
                <Select className="rjjp-select rjjp-grow" value={scene.index} onChange={(e) => choose(Number(e.target.value))} aria-label="Scene">
                  {script.scenes.map((s) => <option key={s.index} value={s.index}>{s.number} · {s.heading}</option>)}
                </Select>
              </div>
              <label className="rjjp-check">
                <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow the cursor
              </label>
              <div className="rjjp-meta">{formatPages(scene.eighths)} pages{scene.speakers.length ? ` · ${scene.speakers.join(', ')}` : ''}</div>
            </div>

            <div className="rjjp-section">
              <div className="rjjp-title">Shooting method</div>
              <div className="rjjp-chips">
                {SCENE_METHODS.map((m) => (
                  <button key={m.id} type="button" aria-pressed={methodsNow.includes(m.id)}
                    className={`rjjp-chip${methodsNow.includes(m.id) ? ' on' : ''}`} onClick={() => toggleMethod(m.id)}>
                    {m.label}
                  </button>
                ))}
              </div>
              <label className="rjjp-row rjjp-adr">
                <span>ADR</span>
                <Select className="rjjp-select" value={entry.adr === null ? 'auto' : entry.adr ? 'yes' : 'no'} onChange={(e) => setAdr(e.target.value)}>
                  <option value="auto">Auto ({adrAuto ? 'likely' : 'not needed'})</option>
                  <option value="yes">Needed</option>
                  <option value="no">Not needed</option>
                </Select>
              </label>
            </div>

            <div className="rjjp-section">
              <div className="rjjp-title">Elements in this scene</div>
              {tags.length === 0 && <div className="rjjp-hint">Nothing tagged yet. Select words in the script and tag them, or accept a suggestion below.</div>}
              {tags.map((tag) => {
                const el = elementEntry(script.data, tag.id);
                const cat = catOf(tag.categoryId);
                const asset = needsAsset(script, tag);
                const fallback = el.method ? '' : elementMethod(script, tag);
                const fallbackLabel = fallback ? `${ELEMENT_METHODS.find((m) => m.id === fallback)?.label} · film default` : 'Method…';
                return (
                  <div key={tag.id} className="rjjp-element">
                    <div className="rjjp-row">
                      <span className="rjjp-dot" style={{ background: cat?.color ?? 'var(--fd-text-muted)' }} />
                      <span className="rjjp-grow rjjp-name" title={cat?.name}>{tag.name || tag.text}</span>
                      <Select className="rjjp-select" value={el.method} aria-label="Method"
                        onChange={(e) => setElement(tag.id, { method: e.target.value as ElementMethod | '' })}>
                        <option value="">{fallbackLabel}</option>
                        {ELEMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                      </Select>
                    </div>
                    {animatable(script, tag) && (
                      <div className="rjjp-row rjjp-asset">
                        <span className="rjjp-hint">Animation</span>
                        <Select className="rjjp-select rjjp-grow" value={el.anim} aria-label="Animation"
                          onChange={(e) => setElement(tag.id, { anim: e.target.value as AnimationMethod | '' })}>
                          <option value="">None / not animated</option>
                          {ANIMATION_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                        </Select>
                      </div>
                    )}
                    {asset && (
                      <div className="rjjp-row rjjp-asset">
                        <span className="rjjp-hint">Type</span>
                        <Select className="rjjp-select rjjp-grow" value={el.kind ?? ''} aria-label="Asset type"
                          onChange={(e) => setElement(tag.id, { kind: (e.target.value || undefined) as AssetKind | undefined })}>
                          <option value="">{`${ASSET_KINDS.find((k) => k.id === assetKind(script, tag))?.label} · guessed`}</option>
                          {ASSET_KINDS.map((k) => <option key={k.id} value={k.id}>{`${k.label} (${k.prefix}_)`}</option>)}
                        </Select>
                      </div>
                    )}
                    {asset && (
                      <div className="rjjp-row rjjp-asset">
                        <Select className="rjjp-select" value={el.status} aria-label="Asset status"
                          onChange={(e) => setElement(tag.id, { status: e.target.value as AssetStatus })}>
                          {ASSET_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                        </Select>
                        <input className="rjjp-input rjjp-grow" placeholder="Asset file (.usd, .hip, .blend)" defaultValue={el.file}
                          key={`${tag.id}:${el.file}`}
                          onBlur={(e) => { if (e.target.value !== el.file) setElement(tag.id, { file: e.target.value.trim() }); }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <KitsuSection editor={editor} script={script} update={update} />

            {suggestions.length > 0 && (
              <div className="rjjp-section">
                <div className="rjjp-title">Suggestions</div>
                {suggestions.map((s) => (
                  <div key={`${s.category}:${s.text}`} className="rjjp-row rjjp-suggestion" title={s.why}>
                    <span className="rjjp-grow"><b>{s.text}</b> <span className="rjjp-hint">· {s.category === 'vfx' ? 'VFX' : 'Sound'}{s.method ? `, ${ELEMENT_METHODS.find((m) => m.id === s.method)?.label}` : ''}</span></span>
                    <button type="button" className="rjjp-btn" onClick={() => accept(s)}>Tag</button>
                  </div>
                ))}
                <div className="rjjp-hint">Suggestions come from words in the action. Only what you tag is kept.</div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Tile({ value, label }: { value: string | number; label: string }) {
  return <div className="rjjp-tile"><div className="rjjp-tile-value">{value}</div><div className="rjjp-tile-label">{label}</div></div>;
}

export { PLUGIN_ID };
