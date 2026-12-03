// Turns parsed BB-code into DOM elements.
// Text always becomes text nodes; tags become fixed elements with fixed CSS
// classes. No user input ever reaches innerHTML, an attribute or a style.

import { t } from './i18n.ts';
import { parseBbcode, type BbElement, type BbNode } from '../../shared/bbcode.ts';

function elementFor(node: BbElement): HTMLElement {
  switch (node.tag) {
    case 'b':
      return document.createElement('strong');
    case 'i':
      return document.createElement('em');
    case 'u':
      return Object.assign(document.createElement('span'), { className: 'fmt-u' });
    case 's':
      return document.createElement('s');
    case 'color':
      return Object.assign(document.createElement('span'), { className: `fmt-color fmt-color--${node.color}` });
    case 'spoiler': {
      const el = Object.assign(document.createElement('span'), { className: 'fmt-spoiler', tabIndex: 0, title: t('fmt.reveal') });
      el.setAttribute('role', 'button');
      const reveal = () => el.classList.add('fmt-spoiler--open');
      el.addEventListener('click', reveal);
      el.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && reveal());
      return el;
    }
    default: // rainbow, glow, shake
      return Object.assign(document.createElement('span'), { className: `fmt-${node.tag}` });
  }
}

function build(nodes: BbNode[], parent: Node): void {
  for (const node of nodes) {
    if (typeof node === 'string') {
      parent.appendChild(document.createTextNode(node));
    } else {
      const el = elementFor(node);
      build(node.children, el);
      parent.appendChild(el);
    }
  }
}

export function renderBbcode(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  build(parseBbcode(text), fragment);
  return fragment;
}
