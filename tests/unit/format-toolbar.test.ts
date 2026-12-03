// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { tagAround, wrapSelection } from '../../src/client/components/format-toolbar.ts';

function box(value: string, start: number, end: number): HTMLTextAreaElement {
  const ta = document.createElement('textarea');
  ta.value = value;
  document.body.append(ta);
  ta.setSelectionRange(start, end);
  return ta;
}

describe('format toolbar', () => {
  it('finds the tag around a position', () => {
    const v = 'a [color=red]b[/color]';
    expect(tagAround(v, 5)).toEqual([2, 13]); // inside "[color=red]"
    expect(tagAround(v, 2)).toBeNull(); // right before it is not inside
    expect(tagAround(v, 13)).toBeNull(); // right after it neither
  });

  it('wraps the selection', () => {
    const ta = box('hello world', 6, 11);
    wrapSelection(ta, '[b]', '[/b]');
    expect(ta.value).toBe('hello [b]world[/b]');
  });

  it('never cuts an existing tag in half', () => {
    // selection "or[/col" — starts inside the text, ends inside "[/color]"
    const v = '[color=red]color[/color] x';
    const ta = box(v, 14, 19);
    wrapSelection(ta, '[i]', '[/i]');
    expect(ta.value).toBe('[color=red]col[i]or[/color][/i] x');
  });
});
