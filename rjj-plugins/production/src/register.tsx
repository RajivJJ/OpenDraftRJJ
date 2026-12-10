/**
 * RJJ Production — build-time plugin entry. Importing this registers it.
 *
 * Built into RJJ Draft with OPENDRAFT_PLUGINS pointing here (see the
 * folder's README and build-rjj.ps1 at the repository root).
 */
import { FaFilm } from 'react-icons/fa';
import { pluginRegistry } from '@core/plugins/registry';
import BreakdownPanel from './BreakdownPanel';
import { PLUGIN_ID, assetListReport, soundSpottingReport, vfxBreakdownReport } from './model';
import { readScript } from './script';

const openPanel = () =>
  document.dispatchEvent(new CustomEvent('plugin-panel:open', { detail: { panelId: 'rjj-breakdown' } }));

pluginRegistry.register({
  id: PLUGIN_ID,
  name: 'RJJ Production',
  version: '0.1.0',
  panels: [
    { id: 'rjj-breakdown', slot: 'right-sidebar', component: BreakdownPanel, label: 'VFX Breakdown', order: 10 },
  ],
  menuItems: [
    { id: 'rjj-breakdown-open', section: 'Production', label: 'VFX Breakdown', icon: <FaFilm />, action: openPanel },
  ],
  reports: [
    { id: 'rjj-vfx-breakdown', label: 'VFX Breakdown', description: 'Every VFX scene: shooting method, elements and how each is done, ADR.', build: (ctx) => vfxBreakdownReport(readScript(ctx.doc)) },
    { id: 'rjj-asset-list', label: 'Asset List', description: 'Each element built in 3D, once: method, status, file and the scenes it is in.', build: (ctx) => assetListReport(readScript(ctx.doc)) },
    { id: 'rjj-sound-spotting', label: 'Sound Spotting List', description: 'Sound effects, Foley, ambience and music by scene, with ADR flags.', build: (ctx) => soundSpottingReport(readScript(ctx.doc)) },
  ],
});
