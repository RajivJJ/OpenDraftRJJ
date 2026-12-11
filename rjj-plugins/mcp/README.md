# RJJ Draft MCP server

Lets Hermes, Claude or any other MCP client work on the scripts in one
project folder: read them, rewrite or add scenes, and do the production
breakdown (tagging, VFX methods, 3D asset status, capture), the same way
RJJ Draft's VFX Breakdown panel does.

It runs on your PC, started by the agent app. It only ever touches
`.fountain` files inside the project folder you give it.

## Build and connect

From the repo folder, in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\build-rjj-mcp.ps1 -Project "D:\Projects\RJJ_Film"
```

It builds `rjj-plugins\mcp\dist\rjj-draft-mcp.mjs` and prints the exact lines
to paste into each app's config:

- **Hermes:** under `mcp_servers:` in `%USERPROFILE%\.hermes\config.yaml`, then
  run `/reload-mcp` in a chat.
- **Claude Desktop:** under `"mcpServers"` in Settings → Developer → Edit
  Config, then restart Claude.

Run the script again after pulling changes. To work on another project, add a
second entry with a different name and folder.

## Tools

| Tool | What it does |
|---|---|
| `list_scripts` | The .fountain files in the project |
| `get_outline` | Every scene: number, heading, pages, who speaks, how it's shot, what's tagged; plus the version for edits |
| `get_scene` | One scene's Fountain text with its breakdown |
| `get_breakdown` | All tagged elements, methods, asset status, scenes; the review list |
| `get_report` | `vfx`, `assets`, `sound` or `capture`, as RJJ Draft prints them |
| `suggest_elements` | Words that look like VFX or sound elements, not tagged yet |
| `list_options` | The values each setting takes |
| `replace_scene`, `insert_scene` | Rewrite or add a scene |
| `tag_element` | Tag words in a scene (props, vehicles, VFX, 3D assets, sounds, cast) |
| `set_element` | Method, animation (e.g. video mocap), asset status, file, Kitsu asset type |
| `set_scene` | Shooting methods and ADR |
| `set_production_type` | Live action or full CG |

## How it stays safe

- **Your edits win.** A scene edit must quote the version the agent read. If
  the file changed since (you typed in RJJ Draft and saved, or Hermes wrote it),
  the edit is refused and the agent has to read again.
- **Backups.** Before writing, the server copies the file to
  `.rjj-draft-backups\<script>\` in the project folder. A burst of edits
  shares one backup (the file as it was before the burst); the last 30 are kept.
- **Script text is edited as text.** Only the scene being changed is touched;
  spacing, notes and boneyard elsewhere stay as written.
- **The breakdown block is kept for you.** Agents never write the
  `/* OpenDraft plugin data */` block themselves; other plugins' data in it is
  left alone.

## How tags reach RJJ Draft

A .fountain file can't hold highlights, so RJJ Draft keeps, in the file's
plugin data block, where each tag's words are and (new in 0.4) the tag list by
name and category. A tag an agent adds is marked new there. When RJJ Draft next
opens or reloads the file, it makes the tag its own (joining an existing tag
with the same name and category, or adding a category it doesn't have yet)
and highlights the words.

Work with the script open in RJJ Draft as a linked file (Open Folder as
Project) so reloads are automatic. If you have unsaved changes when an agent
writes, RJJ Draft asks which version to keep, as it does for any outside
change.

## Developing

```sh
npm install
npm test          # tests on real files in a temp folder
npm run build     # dist/rjj-draft-mcp.mjs
npm run typecheck # slow (a few minutes): the MCP SDK's types are heavy
```

The server reuses core's Fountain parser and scene report code and the
production plugin's model, so page counts, VFX rules and reports match the
app. Core's code expects a browser in places; `src/shim.ts` gives it an empty
in-memory storage and keeps stdout for the protocol.
