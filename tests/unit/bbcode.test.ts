import { describe, expect, it } from 'vitest';
import { MAX_DEPTH, parseBbcode, stripBbcode } from '../../src/shared/bbcode.ts';

describe('BB-code parser', () => {
  it('parses simple and nested tags', () => {
    expect(parseBbcode('a [b]bold[/b] c')).toEqual(['a ', { tag: 'b', children: ['bold'] }, ' c']);
    expect(parseBbcode('[b][i]x[/i][/b]')).toEqual([{ tag: 'b', children: [{ tag: 'i', children: ['x'] }] }]);
  });

  it('is case-insensitive', () => {
    expect(parseBbcode('[B]x[/b]')).toEqual([{ tag: 'b', children: ['x'] }]);
    expect(parseBbcode('[COLOR=Red]x[/color]')).toEqual([{ tag: 'color', color: 'red', children: ['x'] }]);
  });

  it('only accepts colors from the palette', () => {
    expect(parseBbcode('[color=blue]x[/color]')).toEqual([{ tag: 'color', color: 'blue', children: ['x'] }]);
    expect(parseBbcode('[color=black]x[/color]')).toEqual(['[color=black]x[/color]']);
    expect(parseBbcode('[color]x[/color]')).toEqual(['[color]x[/color]']);
  });

  it('keeps anything that only looks like markup as text', () => {
    const evil = '[color=red" onmouseover="alert(1)]x[/color] <script>alert(2)</script> [url=javascript:x]y[/url]';
    expect(stripBbcode(evil)).toBe(evil);
    expect(parseBbcode(evil).every((n) => typeof n === 'string')).toBe(true);
  });

  it('leaves unclosed, stray and unknown tags as text', () => {
    expect(parseBbcode('[b]never closed')).toEqual(['[b]never closed']);
    expect(parseBbcode('stray [/i] close')).toEqual(['stray [/i] close']);
    expect(parseBbcode('[x]unknown[/x]')).toEqual(['[x]unknown[/x]']);
    expect(parseBbcode('[b=1]x[/b]')).toEqual(['[b=1]x[/b]']);
  });

  it('repairs crossed tags like browsers do (the bug from the screenshot)', () => {
    // the toolbar can produce this when a selection includes half of a tag pair
    expect(parseBbcode('Bo[b]ld i[i][/b]tal[/i]ic')).toEqual([
      'Bo',
      { tag: 'b', children: ['ld i'] },
      { tag: 'i', children: ['tal'] },
      'ic',
    ]);
    expect(parseBbcode('[b]bold [i]both[/b] italic[/i]')).toEqual([
      { tag: 'b', children: ['bold ', { tag: 'i', children: ['both'] }] },
      { tag: 'i', children: [' italic'] },
    ]);
    // colors survive the repair too
    expect(parseBbcode('[color=red]a[u]b[/color]c[/u]')).toEqual([
      { tag: 'color', color: 'red', children: ['a', { tag: 'u', children: ['b'] }] },
      { tag: 'u', children: ['c'] },
    ]);
  });

  it('limits nesting depth', () => {
    const deep = '[b]'.repeat(MAX_DEPTH + 2) + 'x' + '[/b]'.repeat(MAX_DEPTH + 2);
    const countDepth = (nodes: ReturnType<typeof parseBbcode>): number =>
      Math.max(0, ...nodes.map((n) => (typeof n === 'string' ? 0 : 1 + countDepth(n.children))));
    expect(countDepth(parseBbcode(deep))).toBeLessThanOrEqual(MAX_DEPTH);
  });

  it('strips formatting for quotes', () => {
    expect(stripBbcode('[b]hi[/b] [rainbow]there[/rainbow] [spoiler]secret[/spoiler]')).toBe('hi there secret');
  });
});
