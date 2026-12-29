import type { Annotation } from '../../types';
import { rangeRectsToPdfQuads, type PdfCoordinateViewport } from './coordinates';
import { textSelectionRects } from './selectionGeometry';

const compact = (s: string) => s.replace(/[\s\u00ad\u200b]/g, '');

// arXiv revisions share a workspace, not necessarily a page layout. Never
// overwrite the original coordinates: another version may still use them.
export function anchorPageMarkup(page: HTMLElement, viewport: PdfCoordinateViewport, annotations: Annotation[]) {
  const layer = page.querySelector('.textLayer');
  if (!layer || !annotations.length) return annotations;
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const positions: { node: Node; offset: number }[] = [];
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.textContent || '';
    for (let offset = 0; offset < value.length; offset++) {
      if (!compact(value[offset])) continue;
      positions.push({ node, offset });
      text += value[offset];
    }
  }
  if (!text) return annotations;
  const bounds = page.getBoundingClientRect();
  return annotations.flatMap((a): Annotation[] => {
    if (a.type && !['highlight', 'strikeout', 'underline'].includes(a.type)) return [a];
    const quote = compact(a.anchor?.quote || a.text || '');
    if (!quote) return [a];
    const matches: number[] = [];
    for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) matches.push(i);
    const candidates = matches.length <= 1 ? matches : matches.filter(i =>
      text.slice(0, i).endsWith(compact(a.anchor?.prefix || ''))
      && text.startsWith(compact(a.anchor?.suffix || ''), i + quote.length));
    // Keep unresolved notes in the sidebar, not over unrelated page content.
    const original = (a.quadPoints || a.quads)?.[0]?.points[0];
    for (const i of candidates) {
      const start = positions[i], end = positions[i + quote.length - 1];
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset + 1);
      const quads = rangeRectsToPdfQuads(textSelectionRects(range, page), bounds, viewport);
      const first = quads[0]?.points[0];
      if (!first) continue;
      if (candidates.length > 1 && (!original || Math.hypot(first.x - original.x, first.y - original.y) > 3)) continue;
      return [{ ...a, quadPoints: quads }];
    }
    return [];
  });
}
