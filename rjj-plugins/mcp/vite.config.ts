// Builds the MCP server into one Node file, dist/rjj-draft-mcp.mjs, with
// core's script code inside it: `npm run build` here.
import { fileURLToPath } from 'node:url';

const core = fileURLToPath(new URL('../../frontend/', import.meta.url));

// A plain object, not defineConfig: this folder has no vite of its own to import.
export default {
  resolve: { alias: [{ find: /^@core\//, replacement: `${core}src/` }] },
  logLevel: 'warn',
  ssr: { noExternal: true },
  build: {
    ssr: 'src/server.ts',
    outDir: 'dist',
    emptyOutDir: false,
    target: 'node20',
    minify: false,
    rolldownOptions: { output: { format: 'esm', entryFileNames: 'rjj-draft-mcp.mjs', codeSplitting: false } },
  },
};
