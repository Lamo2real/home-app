/** The one list of sources (root CREDITS.md) and the page that shows it (docs/INSTALL-AND-SETTINGS.md §2). */
import { describe, expect, it } from 'vitest';
import MD from '../../CREDITS.md?raw';
import { parseCredits } from '../src/lib/credits';

/** Every list that lies beside the files Lumen ships. */
const BESIDE = import.meta.glob('../public/assets/**/*redits.{txt,md}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const BESIDE_CAPS = import.meta.glob('../public/assets/**/CREDITS.{txt,md}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('CREDITS.md', () => {
  const c = parseCredits(MD), items = c.sections.flatMap((s) => s.items);

  it('names every source, each with its address and its licence', () => {
    const names = items.map((i) => i.name);
    for (const n of ['Poly Haven', 'ambientCG', 'Quaternius', 'Kenney', 'OpenStreetMap', 'Esri World Imagery', 'Open-Meteo', 'three.js']) expect(names).toContain(n);
    expect(new Set(names).size).toBe(names.length);
    for (const i of items) { expect(i.url).toMatch(/^https:\/\//); expect(i.licence).not.toBe(''); expect(i.words).toMatch(/^[A-Z©].*\.$/); }
    expect(c.lead).toHaveLength(1);
    expect(JSON.stringify(c)).not.toContain('<!--');
  });

  it('has the maker of everything named beside the shipped files', () => {
    const hosts = new Set(items.map((i) => new URL(i.url).hostname));
    for (const [file, text] of Object.entries({ ...BESIDE, ...BESIDE_CAPS })) {
      for (const [, host] of text.matchAll(/https:\/\/([a-z0-9.-]+)/g)) if (host !== 'creativecommons.org') expect(hosts, `${file}: ${host}`).toContain(host!.replace(/\.$/, ''));
    }
  });
});

it('a line that cannot be read is a mistake, never left out in silence', () => {
  expect(() => parseCredits('## A\n\n- Somebody, CC0: things.')).toThrow(/cannot be read/);
  expect(parseCredits('# T\n\nHello\nyou.\n\n## A\nWords.\n- [B](https://b.example), MIT: does\n  this.\n')).toEqual({
    lead: ['Hello you.'], sections: [{ title: 'A', text: ['Words.'], items: [{ name: 'B', url: 'https://b.example', licence: 'MIT', words: 'Does this.' }] }],
  });
});
