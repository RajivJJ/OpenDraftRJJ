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
  (CRASH, SMASH). Character names, runs of capitals (RJJ FILMS LOGO) and
  lines written all in capitals (titles, supers) are skipped. **Tag** makes a real
  Production Tag; nothing is kept unless you tag it.

## Full-CG films and performance capture

- **This film is: Live action / Full CG** at the top of the panel. In a
  full-CG film every scene reads as **Full CG** and every **3D Asset** as a
  **CG model** unless you set otherwise (the default shows as *film
  default*), and ADR is never suggested — animation records dialogue in the
  booth. The dashboard shows **Capture scenes** instead of Screen stage.
- An animated asset — anything CG, a digital double, AI generated, or tagged
  3D Asset — gets an **Animation** method: Keyframe, Video mocap, Mocap suit,
  Facial capture, Performance capture (body + face), AI animation.
- A character whose animation is captured (video mocap, suit, facial or
  performance capture) is listed in the **Performance Capture List** report
  for every scene they speak or appear in, with their speeches and words —
  the sessions to book. Tag the character by name (e.g. ANIL) as a 3D Asset.

## Send to Kitsu

At the bottom of the panel. Connect with Kitsu's address (self-hosted:
`http://localhost:8012`), your email and password — the password is used to
log in and never saved; the session lasts until RJJ Draft closes.

Choose the production, **Check what will be sent**, then **Send**:

- **Sequences** from the script's outermost sections (`# Sequence 1: The
  Commute` → **SQ010**, description "The Commute"); with no sections, one
  sequence per scene. Numbered SQ010, SQ020 … in order.
- **Assets**: every element built in 3D, named by type prefix — `CHR_Anil`,
  `ENV_Server_City`, `PRP_…`, `FX_…`. The type is guessed (characters from
  dialogue and the Cast category, effects from FX categories and simulation)
  and can be set per element in the panel. A tag already named `CHR_Nexus`
  is used as it is. Description: the tag's notes, method, animation, file and
  the sequences and scenes it appears in.
- **Tasks** for each new asset, one per asset step of the production, set
  from its build status: *Rigging* with steps Modeling → Shading → Rigging
  means Modeling and Shading done, Rigging in progress.
- **Sending again** updates the same items — even after renaming — and
  creates only what is new. Assets already in Kitsu keep their task statuses:
  from then on progress is tracked there.

Shots come from previs (stage 2). The web version cannot reach a Kitsu
without cross-origin permission; the desktop app can.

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

The block also lists the script's tags by name and category, so other
programs can read the breakdown. Hermes or Claude can add tags of their own
through the RJJ Draft MCP server (`rjj-plugins/mcp`): a tag written there is
marked new, and RJJ Draft makes it its own and highlights its words the next
time it opens or reloads the file.

## Reports

Tools → Analytics → Reports, with CSV and PDF export:

- **VFX Breakdown** — each VFX scene, its shooting method, its elements with
  their methods, and ADR.
- **Asset List** — every 3D asset once: category, method, status, file, scenes.
- **Performance Capture List** — each captured performer, scene by scene,
  with capture type, speeches and words.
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
KITSU_TEST_URL=http://localhost:8012 npm test   # also sends a sample to a real Kitsu
npm run typecheck # against core's own source
```

Imports from core use `@core/…`. Nothing under `frontend/` is changed by this
plugin, so merging upstream OpenDraft stays simple.
