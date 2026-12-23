/**
 * What Home loads apart from the rest of the app (docs/LIVE-SUN.md "A first visit"): the engine with three.js, and the checks of
 * the house it builds. The page itself is there sooner; index.html names these files, so they come at the same time (vite.config.ts).
 */
export { createHouse } from './index';
export { demoHouse } from './house/demo-house';
export { cleanHouse } from '../lib/house-spec';
