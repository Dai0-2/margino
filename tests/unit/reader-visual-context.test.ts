import { expect, it, vi } from 'vitest';
import { encodeFigure } from '../../src/services/readerVisualContext';

it('retains sharp PNG text when the figure fits the bridge budget', () => {
  const canvas = document.createElement('canvas');
  const png = 'data:image/png;base64,AAAA';
  const encode = vi.spyOn(canvas, 'toDataURL').mockReturnValue(png);
  expect(encodeFigure(canvas)).toBe(png);
  expect(encode).toHaveBeenCalledTimes(1);
});

it('rejects oversized images before sending, and tries JPEG first at the same resolution', () => {
  const canvas = document.createElement('canvas');
  const jpeg = 'data:image/jpeg;base64,AAAA';
  const encode = vi.spyOn(canvas, 'toDataURL').mockImplementation(mime => 'data:' + mime + ';base64,' + 'A'.repeat(360000));
  expect(encodeFigure(canvas)).toBeUndefined();
  encode.mockReturnValueOnce('data:,').mockReturnValueOnce(jpeg);
  expect(encodeFigure(canvas)).toBe(jpeg);
});
