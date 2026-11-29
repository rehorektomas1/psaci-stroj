// The popup's text box is a small rich editor: pasted headings, bold, italic and lists stay
// visible, and toMarkdown() turns them into the Markdown the planner already understands.

const BLOCK = /^(p|div|td|th|blockquote|pre|section|article|tr|dt|dd|figcaption)$/;

// Keeps only headings, paragraphs, lists, bold and italic from pasted HTML (Google Docs, Word, web).
export function sanitize(html) {
  const src = new DOMParser().parseFromString(html, 'text/html').body;
  const out = document.createElement('div');
  let block = null, list = null, depth = 0;
  const open = (tag) => { block = document.createElement(tag); (tag === 'li' && list ? list : out).append(block); };

  function walk(node, b, i, inLi) {
    if (node.nodeType === 3) {
      const t = node.textContent.replace(/\s+/g, ' ');
      if (!block && !t.trim()) return;
      if (!block) open(inLi && list ? 'li' : 'p');
      let n = document.createTextNode(t);
      if (i) { const e = document.createElement('i'); e.append(n); n = e; }
      if (b) { const e = document.createElement('b'); e.append(n); n = e; }
      block.append(n);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (/^(script|style|meta|link|title|head|img|svg|button|input|select|textarea)$/.test(tag)) return;
    if (tag === 'br') { block = null; return; }
    const fw = node.style.fontWeight, fs = node.style.fontStyle;
    // Google Docs wraps everything in <b style="font-weight:normal">, so the style wins over the tag.
    if (/^(b|strong)$/.test(tag) || /bold|[6-9]00/.test(fw)) b = true;
    if (/normal|[1-5]00/.test(fw)) b = false;
    if (/^(i|em)$/.test(tag) || fs === 'italic') i = true;
    if (fs === 'normal') i = false;
    const kids = () => node.childNodes.forEach((c) => walk(c, b, i, inLi));

    if (tag === 'ul' || tag === 'ol') {
      // Nested lists are flattened into the outer one.
      if (depth++ === 0) { list = document.createElement(tag); out.append(list); }
      block = null;
      node.childNodes.forEach((c) => walk(c, b, i, true));
      if (--depth === 0) list = null;
      block = null;
    } else if (tag === 'li') {
      if (list) open('li'); else block = null;
      kids();
      block = null;
    } else if (/^h[1-6]$/.test(tag)) {
      open(tag);
      kids();
      block = null;
    } else if (BLOCK.test(tag) && !inLi) {
      block = null;
      kids();
      block = null;
    } else kids();
  }
  walk(src, false, false, false);
  return out.innerHTML;
}

// Plain text (e.g. copied from a PDF): one paragraph per line, "•" / "-" lines become a list.
export function plainToHtml(text) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let html = '', inList = false;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const item = line.match(/^[•●▪◦\-*]\s+(.*)/);
    if (item && !inList) { html += '<ul>'; inList = true; }
    if (!item && inList) { html += '</ul>'; inList = false; }
    html += item ? `<li>${esc(item[1])}</li>` : `<p>${esc(line)}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}

// Inline text of a block. With `md`, bold/italic runs get ** / * around them (spaces stay outside).
function inline(node, md) {
  const runs = [];
  (function collect(n, b, i) {
    if (n.nodeType === 3) return runs.push({ t: n.textContent.replace(/\s+/g, ' '), b, i });
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toLowerCase();
    if (tag === 'br') return runs.push({ t: ' ', b, i });
    n.childNodes.forEach((c) => collect(c, b || /^(b|strong)$/.test(tag), i || /^(i|em)$/.test(tag)));
  })(node, false, false);
  let s = '';
  for (const r of runs) {
    if (!md || (!r.b && !r.i)) { s += r.t; continue; }
    const [, pre, core, post] = r.t.match(/^(\s*)([\s\S]*?)(\s*)$/);
    // shortcut: bold+italic is typed as bold only, the planner has no syntax for both at once.
    const mark = r.b ? '**' : '*';
    s += core ? pre + mark + core + mark + post : r.t;
  }
  return s.replace(/\s+/g, ' ').trim();
}

// Editor content → Markdown (md = true, for Google Docs formatting) or plain text.
export function toMarkdown(root, md) {
  const blocks = []; // [kind, text]
  let loose = document.createElement('p');
  const flush = () => { if (loose.childNodes.length) blocks.push(['p', inline(loose, md)]); loose = document.createElement('p'); };
  for (const n of [...root.childNodes]) {
    const tag = n.nodeType === 1 ? n.tagName.toLowerCase() : '';
    if (tag === 'br') { flush(); continue; }
    if (/^h[1-6]$/.test(tag) || tag === 'p' || tag === 'div' || tag === 'ul' || tag === 'ol') {
      flush();
      if (tag === 'ul' || tag === 'ol') {
        [...n.children].forEach((li, k) => blocks.push([tag, inline(li, md), k + 1]));
      } else blocks.push([tag[0] === 'h' ? tag : 'p', inline(n, md)]);
    } else loose.append(n.cloneNode(true));
  }
  flush();

  const lines = [];
  let prev = null;
  for (const [kind, text, num] of blocks) {
    if (!text) continue;
    const list = kind === 'ul' || kind === 'ol';
    // Blank line between paragraphs and around lists; none inside a list or right after a heading.
    if (prev && !(list && prev === kind) && !(prev[0] === 'h' && !list && kind[0] !== 'h')) lines.push('');
    if (kind[0] === 'h') lines.push(md ? '#'.repeat(+kind[1]) + ' ' + text : text);
    else if (kind === 'ul') lines.push('- ' + text);
    else if (kind === 'ol') lines.push((md ? 1 : num) + '. ' + text);
    else lines.push(text);
    prev = kind;
  }
  return lines.join('\n');
}
