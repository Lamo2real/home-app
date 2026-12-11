import { describe, expect, it } from 'vitest';
import { toolHelpText } from '../src/ui/plan/input';

describe('Plan help matches the input', () => {
  it.each(['wall', 'room', 'door', 'window', 'furniture'])('%s on touch: "Tap", no keys or double-click', (tool) => {
    const t = toolHelpText(tool, true)!;
    expect(t).toMatch(/\btap\b/i);
    expect(t).not.toMatch(/click|Esc\b|Shift|Enter/i);
  });
  it('with a mouse it says Click, and may mention the keys', () => {
    expect(toolHelpText('wall', false)).toMatch(/^Click/);
    expect(toolHelpText('wall', false)).toContain('Esc');
    expect(toolHelpText('door', false)).toBe('Click on a wall to add a door. It goes in a free spot on that wall. Then drag it along the wall, drag its square ends to make it wider or narrower, or type its size.');
    expect(toolHelpText('select', false)).toBeUndefined();
  });
});
