// A small BB-code parser for chat messages.
//
//   "[b]bold [color=red]and red[/color][/b] text"
//      → [ { tag: 'b', children: ['bold ', { tag: 'color', color: 'red', children: ['and red'] }] }, ' text' ]
//
// It returns plain DATA, never HTML. The browser turns that data into elements
// with text nodes and fixed CSS classes, so a message can never inject markup,
// attributes or styles. Anything that is not a valid tag stays as plain text:
// unknown tags, unclosed tags, stray closing tags, colors not in the palette.
//
// Crossed tags are repaired the way browsers repair crossed HTML:
//   "[b]bold [i]both[/b] italic[/i]"  →  b("bold ", i("both")), i(" italic")
// (when [/b] arrives, the open [i] is closed and opened again after it).

export const FORMAT_TAGS = ['b', 'i', 'u', 's', 'color', 'rainbow', 'glow', 'shake', 'spoiler'] as const;
export type FormatTag = (typeof FORMAT_TAGS)[number];

/** Only these colors exist — a fixed palette that reads well on every theme. */
export const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'] as const;
export type Color = (typeof COLORS)[number];

export type BbNode = string | BbElement;
export interface BbElement {
  tag: FormatTag;
  color?: Color;
  children: BbNode[];
}

/** Deeper nesting than this is shown as text (protects against silly 500-level nests). */
export const MAX_DEPTH = 6;

const TAG_RE = /\[(\/?)([a-z]+)(?:=([a-z]+))?\]/gi;

interface Frame {
  tag: FormatTag | null; // null = the root
  color?: Color;
  raw: string; // the opening tag as typed, used if it is never closed ('' for a reopened tag)
  children: BbNode[];
}

function toElement(frame: Frame): BbElement {
  return { tag: frame.tag!, ...(frame.color ? { color: frame.color } : {}), children: frame.children };
}

function pushText(target: BbNode[], text: string): void {
  if (!text) return;
  const last = target[target.length - 1];
  if (typeof last === 'string') target[target.length - 1] = last + text;
  else target.push(text);
}

function pushAll(target: BbNode[], nodes: BbNode[]): void {
  for (const n of nodes) {
    if (typeof n === 'string') pushText(target, n);
    else target.push(n);
  }
}

/** An opening tag that is never closed is just text: "[b]hello" stays "[b]hello". */
function unwrap(frame: Frame, into: Frame): void {
  pushText(into.children, frame.raw);
  pushAll(into.children, frame.children);
}

export function parseBbcode(text: string): BbNode[] {
  const root: Frame = { tag: null, raw: '', children: [] };
  const stack: Frame[] = [root];
  let last = 0;

  for (const match of text.matchAll(TAG_RE)) {
    const [raw, slash, rawName, rawArg] = match;
    const name = rawName!.toLowerCase();
    const arg = rawArg?.toLowerCase();
    const top = stack[stack.length - 1]!;
    pushText(top.children, text.slice(last, match.index));
    last = match.index! + raw.length;

    const known = (FORMAT_TAGS as readonly string[]).includes(name);
    if (!known) {
      pushText(top.children, raw);
      continue;
    }
    const tag = name as FormatTag;

    if (!slash) {
      const validArg = tag === 'color' ? (COLORS as readonly string[]).includes(arg ?? '') : arg === undefined;
      if (!validArg || stack.length > MAX_DEPTH) {
        pushText(top.children, raw);
        continue;
      }
      stack.push({ tag, raw, children: [], ...(tag === 'color' ? { color: arg as Color } : {}) });
      continue;
    }

    // A closing tag: find the nearest open tag with this name.
    let i = stack.length - 1;
    while (i > 0 && stack[i]!.tag !== tag) i--;
    if (i === 0 || arg !== undefined) {
      pushText(top.children, raw); // nothing to close → plain text
      continue;
    }
    // Crossed tags: close the tags opened inside it for now...
    const crossed: Frame[] = [];
    while (stack.length - 1 > i) {
      const inner = stack.pop()!;
      crossed.unshift(inner);
      if (inner.children.length > 0) stack[stack.length - 1]!.children.push(toElement(inner));
    }
    const frame = stack.pop()!;
    stack[stack.length - 1]!.children.push(toElement(frame));
    // ...and open them again right after it, so their text keeps its style.
    for (const inner of crossed) stack.push({ tag: inner.tag, ...(inner.color ? { color: inner.color } : {}), raw: '', children: [] });
  }

  pushText(stack[stack.length - 1]!.children, text.slice(last));
  while (stack.length > 1) unwrap(stack.pop()!, stack[stack.length - 1]!);
  return root.children;
}

/** The text without formatting, e.g. for reply quotes: "[b]hi[/b] [x]" → "hi [x]". */
export function stripBbcode(text: string): string {
  const flat = (nodes: BbNode[]): string => nodes.map((n) => (typeof n === 'string' ? n : flat(n.children))).join('');
  return flat(parseBbcode(text));
}
