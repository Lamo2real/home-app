/**
 * Settings, Credits (docs/INSTALL-AND-SETTINGS.md §2): reads the root CREDITS.md, the one list of what Lumen is made
 * with. Only the few forms that file uses: a title, paragraphs, sections, and lines "- [Name](https://...), licence: words".
 */
export type Credit = { name: string; url: string; licence: string; words: string };
export type CreditSection = { title: string; text: string[]; items: Credit[] };
export type Credits = { lead: string[]; sections: CreditSection[] };

const LINE = /^- \[([^\]]+)\]\((https:\/\/[^)\s]+)\), ([^:]+): (.+)$/;

export function parseCredits(md: string): Credits {
  const out: Credits = { lead: [], sections: [] };
  // A line that goes on below is one line: only an empty line, a heading or a new "- " starts another.
  const blocks: string[] = [];
  let open = false;
  for (const raw of md.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { open = false; continue; }
    if (open && !/^(#|- )/.test(line)) blocks[blocks.length - 1] += ` ${line}`;
    else blocks.push(line);
    open = !line.startsWith('#');
  }
  for (const b of blocks) {
    const at = out.sections[out.sections.length - 1];
    if (b.startsWith('## ')) out.sections.push({ title: b.slice(3), text: [], items: [] });
    else if (b.startsWith('# ')) continue;
    else if (b.startsWith('- ')) {
      const m = LINE.exec(b);
      if (!m || !at) throw new Error(`CREDITS.md: a line that cannot be read: ${b.slice(0, 60)}`);
      at.items.push({ name: m[1]!, url: m[2]!, licence: m[3]!, words: m[4]!.charAt(0).toUpperCase() + m[4]!.slice(1) });
    } else (at ? at.text : out.lead).push(b);
  }
  return out;
}
