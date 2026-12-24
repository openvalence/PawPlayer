import { defineConfig, searchForWorkspaceRoot } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Port 5191, strict: Pawscript and the other apps' dev servers take 5173, and a Vite that moved to a free port left the
// window loading whichever app held 5173. src-tauri is cargo's: watching its target folder crashes the dev server (EBUSY) while cargo writes the exe.
// Device playback imports Pawscript's packages/device by path (src/lib/device.js), and the Valence hub's client (src/lib/valence.js),
// so the dev server may serve those folders.
export default defineConfig({
  base: './', plugins: [svelte()], build: { target: 'es2022', chunkSizeWarningLimit: 1000 }, // kB; read from disk, not over a network
  server: { port: 5191, strictPort: true, watch: { ignored: ['**/src-tauri/**'] }, fs: { allow: [searchForWorkspaceRoot(process.cwd()), 'packages/device', 'packages/valence-client'] } },
});
