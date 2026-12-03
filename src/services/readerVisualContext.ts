import { createContext } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PaperChunk } from '../types';

export const ReaderVisualContext = createContext<{
  document: PDFDocumentProxy; page: number;
} | null>(null);

export function visualPage(question: string, chunks: PaperChunk[], current: number) {
  const ref = question.match(/(?:图|表|\bfig(?:ure)?\.?|\btable)\s*(\d+)\b/i)
    ?? question.match(/(?:图|表)\s*(\d+)(?!\d)/);
  if (!ref) return /这张图|这个图|该图|这幅图|这张表|当前页|this (?:figure|chart|table|page)/i.test(question) ? current : undefined;
  const kind = /表|table/i.test(ref[0]) ? '(?:表|\\btable)' : '(?:图|\\bfig(?:ure)?\\.?)';
  const label = new RegExp(kind + '\\s*' + ref[1] + '(?!\\d)', 'i');
  const caption = new RegExp(label.source + '\\s*[:：.．]', 'i');
  return chunks.find(c => c.page === current && caption.test(c.text))?.page
    ?? chunks.find(c => caption.test(c.text))?.page
    ?? chunks.find(c => c.page === current && label.test(c.text))?.page
    ?? current;
}

// Leave room for context and JSON framing within the native host message.
const IMAGE_URL_LIMIT = 360_000;

export function encodeFigure(canvas: HTMLCanvasElement): string | undefined {
  for (const [mime, quality] of [
    ['image/png', undefined], ['image/jpeg', 0.85], ['image/jpeg', 0.68], ['image/jpeg', 0.5],
  ] as const) {
    const url = canvas.toDataURL(mime, quality);
    const prefix = `data:${mime};base64,`;
    if (url.length <= IMAGE_URL_LIMIT && url.startsWith(prefix) && url.length > prefix.length) return url;
  }
}

export async function renderVisualPage(pdf: PDFDocumentProxy, number: number) {
  const page = await pdf.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2.5, 1800 / Math.max(base.width, base.height)) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  try {
    await page.render({ canvas, viewport, background: 'white' }).promise;
    // Preserve page resolution first; native messaging also limits encoded payload size.
    for (const side of [1800, 1440, 1080, 800, 600]) {
      const scale = Math.min(1, side / Math.max(canvas.width, canvas.height));
      const output = scale === 1 ? canvas : document.createElement('canvas');
      if (output !== canvas) {
        output.width = Math.max(1, Math.round(canvas.width * scale));
        output.height = Math.max(1, Math.round(canvas.height * scale));
        const ctx = output.getContext('2d');
        if (!ctx) throw new Error('无法生成论文页图像。');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, output.width, output.height);
      }
      const image = encodeFigure(output);
      if (output !== canvas) output.width = output.height = 0;
      if (image) return image;
    }
    throw new Error('论文页图像无法压缩到附件大小限制以内。');
  } finally {
    canvas.width = canvas.height = 0;
  }
}
