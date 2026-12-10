import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { buildVersion, stampServiceWorker } from './sw-stamp';

/**
 * Stamps dist/sw.js with the build version, so each deploy ships a byte-different worker: the browser
 * reinstalls it, re-caches the shell, and the per-version cache names let activate drop old assets.
 */
export function swVersion(): Plugin {
  let outDir = 'dist';
  let files: string[] = [];
  return {
    name: 'lumen-sw-version',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      files = Object.keys(bundle);
    },
    closeBundle() {
      const sw = resolve(outDir, 'sw.js');
      const index = resolve(outDir, 'index.html');
      if (!existsSync(sw) || !existsSync(index)) return;
      const version = buildVersion(files, readFileSync(index, 'utf8'));
      writeFileSync(sw, stampServiceWorker(readFileSync(sw, 'utf8'), version));
    },
  };
}

/** The build stamp shown in Settings → Me: UTC build time and the commit, "2026-12-10 14:05 · a1b2c3d". */
function buildStamp(): string {
  const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
  let sha = (process.env.GITHUB_SHA ?? '').slice(0, 7);
  if (!sha) {
    try { sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no git */ }
  }
  return sha ? `${when} · ${sha}` : when;
}

export default defineConfig({
  plugins: [react(), swVersion()],
  define: { __LUMEN_VERSION__: JSON.stringify(buildStamp()) },
  server: { port: 5173, strictPort: true, fs: { allow: ['..'] } },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks: { three: ['three'] } } },
  },
  test: { environment: 'jsdom', include: ['test/**/*.test.ts'] },
});
