import { describe, expect, it, vi } from 'vitest';
import { shareDay, shareLinkForDay, shareTextForDay } from '@/lib/app-links/share-day';

describe('shareLinkForDay', () => {
  it('uses the public site inside the app and the page origin on the web', () => {
    expect(shareLinkForDay('2026-12-12', true, 'https://localhost')).toBe('https://the-finance-tracker-app.vercel.app/day-wise?date=2026-12-12');
    expect(shareLinkForDay('2026-12-12', false, 'http://127.0.0.1:47812')).toBe('http://127.0.0.1:47812/day-wise?date=2026-12-12');
  });

  it('refuses anything that is not a real day', () => {
    expect(shareLinkForDay('2026-02-30', false, 'https://x')).toBeNull();
    expect(shareLinkForDay('2026-12-12&x=1', false, 'https://x')).toBeNull();
  });
});

describe('shareDay', () => {
  it('sends the words and the public link to the Android share sheet', async () => {
    const shareText = vi.fn(async () => {});
    const result = await shareDay('2026-12-12', { native: true, plugin: { shareText, info: vi.fn() } });
    expect(result).toBe('shared');
    expect(shareText).toHaveBeenCalledWith({
      title: 'Share this day',
      text: `${shareTextForDay('2026-12-12')}\nhttps://the-finance-tracker-app.vercel.app/day-wise?date=2026-12-12`,
    });
    expect(shareTextForDay('2026-12-12')).toBe('Our values for 12 Dec 2026 in Finance Tracker. Sign in to see them.');
  });

  it('reports a failed Android share', async () => {
    const shareText = vi.fn(async () => {
      throw new Error('NO_SHARE_APP');
    });
    expect(await shareDay('2026-12-12', { native: true, plugin: { shareText, info: vi.fn() } })).toBe('failed');
  });

  it('copies the link when the browser share fails for another reason, and reports a failed copy', async () => {
    const original = navigator.share;
    (navigator as { share?: unknown }).share = vi.fn(async () => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    const copy = vi.fn(async () => true);
    expect(await shareDay('2026-12-12', { native: false, webShare: true, origin: 'https://x', copy })).toBe('copied');
    expect(copy).toHaveBeenCalledWith('https://x/day-wise?date=2026-12-12');
    expect(await shareDay('2026-12-12', { native: false, webShare: false, origin: 'https://x', copy: async () => false })).toBe('failed');
    (navigator as { share?: unknown }).share = original;
  });

  it('shares nothing for a day that is not real', async () => {
    const copy = vi.fn(async () => true);
    expect(await shareDay('nope', { native: false, webShare: false, origin: 'https://x', copy })).toBe('failed');
    expect(copy).not.toHaveBeenCalled();
  });
});
