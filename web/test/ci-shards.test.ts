/** The browser tests are split over machines in .github/workflows/ci.yml: no part may be missing, or its tests never run. */
import { expect, it } from 'vitest';

// Node modules, loaded so that tsc (no Node types here) leaves them alone.
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync(path: string, enc: 'utf8'): string };
const CI = fs.readFileSync(`${cwd}/../.github/workflows/ci.yml`, 'utf8');
const PLAYWRIGHT = fs.readFileSync(`${cwd}/playwright.config.ts`, 'utf8');
const list = (key: string) => CI.match(new RegExp(`^ {8}${key}: \\[(.*)\\]$`, 'm'))![1]!.split(',').map((s) => s.trim());

it('every part of every screen size runs, and each uploads under its own name', () => {
  const [walk, ...shards] = list('part');
  expect(walk).toBe('walk');
  expect(shards).toEqual(shards.map((_, i) => `${i + 1}/${shards.length}`));
  expect(shards.length).toBeGreaterThan(0);
  expect(list('project')).toEqual([...PLAYWRIGHT.matchAll(/name: '([^']+)'/g)].map((m) => m[1]));
  expect(CI).toContain('--project="$PROJECT" --grep "$alone"\n');
  expect(CI).toContain('--project="$PROJECT" --grep-invert "$alone" --shard="$PART"\n');
  for (const a of ['playwright-traces', 'screenshots']) expect(CI).toContain(`name: ${a}-\${{ matrix.project }}-\${{ steps.tests.outputs.slug }}\n`);
});

it('the required check waits for the browser tests and passes them only when all parts did', () => {
  const check = CI.slice(CI.indexOf('\n  check:\n'));
  expect(check).toContain('if: always()');
  expect(check).toContain('needs: [e2e, static, desktop]');
  expect(check).toContain('success) ;; skipped) test "${{ inputs.browser-tests }}" = false ;; *) exit 1 ;;');
});
