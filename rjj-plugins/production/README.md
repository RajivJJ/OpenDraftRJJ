# RJJ Production

RJJ Draft's production plugin: the VFX layer of a script breakdown.

A script names what is in the story — a mech, an explosion, a rooftop. It
never says how any of it is made. This plugin records those decisions beside
the script:

| Layer | Where it lives |
|---|---|
| Elements (props, vehicles, effects, sounds…) | OpenDraft's own Production Tags — so they print in its Breakdown Sheets and travel in FDX |
| How each scene is shot: location, stage, green/blue screen, LED volume, set extension, full CG | this plugin's data in the script |
| ADR: auto-suggested for screen stages and loud scenes, or your own call | this plugin's data |
| How each element is done: practical, CG, FX simulation, digital double, matte, comp, AI generated | this plugin's data |
| For anything built in 3D: status (not started → approved) and file | this plugin's data |

The plugin's data is kept inside the script by core, so it survives save,
.odraft, FDX and Fountain (as a hidden boneyard block).

## Using it

- **Production → VFX Breakdown**, or the **VFX Breakdown** tab on the right.
- The dashboard counts scenes, pages (in eighths), VFX scenes, screen-stage
  scenes, ADR scenes and assets approved.
- **Add** puts the 3D Asset, Foley and Ambience categories beside OpenDraft's
  twenty built-in ones (which already include Visual Effects, Sound, Music).
- Pick a scene (or let it follow the cursor), set its shooting method, and set
  a method for each tagged element. An element done as CG, simulation or
  digital double — or tagged 3D Asset — gets asset status and file fields.
- **Suggestions** come from the scene's action: words that usually mean work
  in post (explodes, mech, rain, hologram…) and sounds written in capitals
  (CRASH, SMASH). Character names are skipped. **Tag** makes a real
  Production Tag; nothing is kept unless you tag it.

## Writing in another program (Hermes, a text editor)

A `.fountain` file holds no tag highlights and no scene ids, so reading back
a file another program rewrote would leave the tags unattached. The plugin
keeps the breakdown attached anyway:

- While highlights exist it records, in its own data, where each one is: the
  scene by heading (and which of several same-named scenes), the words, and
  which match of them.
- When the script comes back with no highlights at all, it puts them back
  where the words still are — in one step kept out of undo — and moves scene
  decisions to their scenes by heading.
- A renamed heading is matched by position when the number of scenes is
  unchanged.
- Whatever cannot be found again (reworded words, a deleted scene) goes on
  **Needs review** in the panel: *Go to scene*, *Tag selection* to attach the
  tag to new words, *Apply to this scene*, or *Dismiss*. Nothing is dropped
  silently.

The data lives in a hidden block at the end of the `.fountain` file
(`/* OpenDraft plugin data … */`); a program rewriting the file should keep
it. If it is lost, RJJ Draft falls back to the copy in its library.

## Reports

Tools → Analytics → Reports, with CSV and PDF export:

- **VFX Breakdown** — each VFX scene, its shooting method, its elements with
  their methods, and ADR.
- **Asset List** — every 3D asset once: category, method, status, file, scenes.
- **Sound Spotting List** — sound, Foley, ambience and music cues by scene,
  plus ADR.

## Building

From the repository root on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File .\build-rjj.ps1
```

Elsewhere: `OPENDRAFT_PLUGINS=$PWD/rjj-plugins/production/src/register.tsx frontend/node_modules/.bin/tauri build`.

## Developing

```bash
npm test          # the plugin's tests, on core's test runner
npm run typecheck # against core's own source
```

Imports from core use `@core/…`. Nothing under `frontend/` is changed by this
plugin, so merging upstream OpenDraft stays simple.
