/**
 * This build's version (the build stamp from vite.config.ts): "2026-12-10 14:05 · a1b2c3d". "dev" when
 * nothing stamped it.
 */
declare const __LUMEN_VERSION__: string | undefined;

export const APP_VERSION: string = typeof __LUMEN_VERSION__ === 'string' && __LUMEN_VERSION__ ? __LUMEN_VERSION__ : 'dev';
