/**
 * A stylesheet as text, without its comments. Vitest stubs CSS imports (even ?raw) to an empty string, so the file is
 * read itself; the module name is built at run time because the web types have no Node typings. Vitest runs from web/.
 */
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync(path: string, enc: 'utf8'): string };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();

export const stylesheet = (name: string) => fs.readFileSync(`${cwd}/src/styles/${name}.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
