/**
 * Tiny, safe markdown-to-DOM renderer for CREDITS.md.
 * Supports headings, paragraphs, ordered/unordered lists, links, bold, italic and inline code.
 * Every node is built with createElement + text nodes; file content never reaches innerHTML.
 * Only http(s) links become anchors; anything else is rendered as plain text.
 */

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

// 1,2: [label](href)   3: <autolink>   4,5: bold   6,7: italic   8: code   9: bare URL
const INLINE =
  /\[([^\]]+)\]\(\s*([^)\s]+)[^)]*\)|<(https?:\/\/[^>\s]+)>|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\n]+)\*|(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])|`([^`]+)`|(https?:\/\/[^\s<>)\]]+)/g;

function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function link(href: string, depth: number, label: string): Node {
  const safe = safeHref(href);
  if (!safe) return inline(label, depth + 1);
  const a = document.createElement('a');
  a.href = safe;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.appendChild(inline(label, depth + 1));
  return a;
}

function wrap(tag: 'strong' | 'em', text: string, depth: number): Node {
  const el = document.createElement(tag);
  el.appendChild(inline(text, depth + 1));
  return el;
}

function inline(text: string, depth = 0): DocumentFragment {
  const frag = document.createDocumentFragment();
  if (depth > 4) {
    frag.appendChild(document.createTextNode(text));
    return frag;
  }
  const re = new RegExp(INLINE.source, 'g');
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    if (m[1] !== undefined) frag.appendChild(link(m[2], depth, m[1]));
    else if (m[3] !== undefined) frag.appendChild(link(m[3], depth, m[3]));
    else if (m[4] !== undefined || m[5] !== undefined) frag.appendChild(wrap('strong', m[4] ?? m[5], depth));
    else if (m[6] !== undefined || m[7] !== undefined) frag.appendChild(wrap('em', m[6] ?? m[7], depth));
    else if (m[8] !== undefined) {
      const code = document.createElement('code');
      code.textContent = m[8];
      frag.appendChild(code);
    } else if (m[9] !== undefined) {
      // Trailing sentence punctuation is not part of the URL.
      const url = m[9].replace(/[.,;:!?]+$/, '');
      frag.appendChild(link(url, depth, url));
      re.lastIndex = m.index + url.length;
    }
    last = re.lastIndex;
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  return frag;
}

/** Renders markdown into `target`. Headings are shifted down by `headingOffset` levels (h1 -> h2 by default). */
export function renderMarkdown(source: string, target: HTMLElement, headingOffset = 1): void {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  let list: HTMLElement | null = null;
  let item: HTMLElement | null = null;
  let itemText: string[] = [];

  const flushItem = (): void => {
    if (item) item.appendChild(inline(itemText.join(' ')));
    item = null;
    itemText = [];
  };
  const flush = (): void => {
    if (para.length) {
      const p = document.createElement('p');
      p.appendChild(inline(para.join(' ')));
      target.appendChild(p);
      para = [];
    }
    flushItem();
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim() || RULE.test(line)) {
      flush();
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flush();
      const level = Math.min(6, h[1].length + headingOffset);
      const el = document.createElement(`h${level}`);
      el.appendChild(inline(h[2]));
      target.appendChild(el);
      continue;
    }
    const li = LIST_ITEM.exec(line);
    if (li) {
      const tag = li[1] ? 'UL' : 'OL';
      if (para.length || !list || list.tagName !== tag) {
        flush();
        list = document.createElement(tag.toLowerCase());
        target.appendChild(list);
      } else {
        flushItem();
      }
      item = document.createElement('li');
      list.appendChild(item);
      itemText.push(li[3]);
      continue;
    }
    // Continuation of a list item or of a paragraph.
    if (item) itemText.push(line.trim());
    else para.push(line.trim());
  }
  flush();
}
