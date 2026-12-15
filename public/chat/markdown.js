import { t } from '../../shared/i18n.js';
import { PiMessageContent } from '../../shared/message-content.js';
import { PiUI } from '../core/ui-common.js';

const MATH = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g;

export function createMarkdownRenderer({ katex, session }) {
  const { markdownLinks } = PiMessageContent;
  const { icons: ICON, escape: esc, attribute } = PiUI;

  const formula = (tex, display) => {
    if (!katex) return null;
    try {
      return katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false, strict: 'ignore', trust: false });
    } catch { return null; }
  };

  function extractMath(source) {
    const formulas = [];
    const text = String(source).replace(MATH, (match, block, bracket, paren, single) => {
      const html = formula(block ?? bracket ?? paren ?? single, block !== undefined || bracket !== undefined);
      if (!html) return match;
      formulas.push(html);
      return `\u0000${formulas.length - 1}\u0000`;
    });
    return { text, formulas };
  }

  const restoreMath = (html, formulas) => (formulas.length
    ? html.replace(/\u0000(\d+)\u0000/g, (_, index) => formulas[Number(index)])
    : html);

  const inline = raw => {
    let text = esc(raw);
    for (const link of markdownLinks(raw)) {
      const url = link.local
        ? '/api/file?' + new URLSearchParams({
            path: link.target,
            sessionId: session.id() || '',
            ...(session.workspaceId() ? { workspace: session.workspaceId() } : {}),
            ...(link.image ? { inline: '1' } : {}),
          })
        : link.target;
      const html = link.image
        ? (() => {
          const name = link.label || t('chat.imageAlt');
          const label = attribute(t('chat.previewImage', {name}));
          const image = `<img class="output-image" src="${attribute(url)}" alt="${attribute(name)}" loading="lazy" />`;
          if (!link.local) return `<button type="button" class="output-image-preview" aria-label="${label}">${image}</button>`;
          const download = new URL(url, location.origin);
          download.searchParams.delete('inline');
          return `<a class="output-image-preview" aria-label="${label}" href="${attribute(download.pathname + download.search)}" download>${image}</a>`;
        })()
        : `<a href="${attribute(url)}" target="_blank" rel="noreferrer">${esc(link.label || link.target)}</a>`;
      text = text.replace(esc(link.markdown), html);
    }
    return text
      .replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`)
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  };

  return function renderMarkdown(src) {
    const out = [];
    const parts = String(src).split(/```/);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2) {
        const body = parts[i].replace(/^[a-zA-Z0-9+-]*\n/, '').replace(/\r?\n$/, '');
        out.push(
          `<div class="code-block${body.includes('\n') ? '' : ' single-line'}">` +
          `<div class="code-actions"><button type="button" class="code-copy ui-icon ui-touch" title="${attribute(t('chat.copyCode'))}" aria-label="${attribute(t('chat.copyCode'))}">${ICON.copy}</button></div>` +
          `<pre><code>${esc(body)}</code></pre></div>`
        );
        continue;
      }
      const { text, formulas } = extractMath(parts[i]);
      out.push(restoreMath(PiMessageContent.markdownBlocks(text, inline, source => {
        const blocks = [];
        for (const chunk of source.split(/\n{2,}/)) {
          const block = chunk.trim();
          if (!block) continue;
          const lines = block.split('\n');
          if (lines.every(l => /^\s*[-*]\s+/.test(l))) {
            blocks.push(`<ul>${lines.map(l => `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`);
          } else if (lines.every(l => /^\s*\d+[.)]\s+/.test(l))) {
            blocks.push(`<ol>${lines.map(l => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`);
          } else if (/^#{1,3}\s/.test(block)) {
            const level = block.match(/^#+/)[0].length;
            blocks.push(`<h${level}>${inline(block.replace(/^#+\s*/, ''))}</h${level}>`);
          } else {
            blocks.push(`<p>${inline(block)}</p>`);
          }
        }
        return blocks.join('');
      }), formulas));
    }
    return out.join('');
  };
}
