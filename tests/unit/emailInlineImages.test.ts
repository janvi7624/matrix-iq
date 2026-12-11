import { describe, expect, it } from 'vitest';
import { buildRawMime, embedLocalImages, localPublicPath } from '../../lib/email/inlineImages';

const APP = 'https://app.example.test';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe('email inline images', () => {
  it('only treats our own public images as embeddable', () => {
    expect(localPublicPath(`${APP}/matrixiq-logo.png`, APP)).toBe('matrixiq-logo.png');
    expect(localPublicPath('https://cdn.other.test/logo.png', APP)).toBeNull();
    expect(localPublicPath(`${APP}/../secret.png`, APP)).not.toBe('../secret.png');
    expect(localPublicPath(`${APP}/page.html`, APP)).toBeNull();
    expect(localPublicPath(`${APP}/matrixiq-logo.png`, '')).toBeNull();
  });

  it('swaps the logo link for a cid and returns the bytes', async () => {
    const html = `<img src="${APP}/matrixiq-logo.png" alt="x" /><img src="https://cdn.other.test/b.png" />`;
    const out = await embedLocalImages(html, APP, async () => PNG);
    expect(out.images).toHaveLength(1);
    expect(out.html).toContain(`src="cid:${out.images[0].cid}"`);
    expect(out.html).toContain('https://cdn.other.test/b.png');
  });

  it('leaves the link alone when the file cannot be read', async () => {
    const html = `<img src="${APP}/matrixiq-logo.png" />`;
    const out = await embedLocalImages(html, APP, async () => { throw new Error('missing'); });
    expect(out).toEqual({ html, images: [] });
  });

  it('builds a related MIME message with the image as an inline part', () => {
    const raw = buildRawMime({
      from: 'MatrixIQ <no-reply@example.test>',
      to: ['a@example.test'],
      subject: 'Welcome — ₹ test',
      html: '<p>hi</p>',
      text: 'hi',
      images: [{ cid: 'logo@x', filename: 'logo.png', contentType: 'image/png', data: PNG }]
    });
    expect(raw).toContain('multipart/related');
    expect(raw).toContain('Content-ID: <logo@x>');
    expect(raw).toContain('Content-Disposition: inline; filename="logo.png"');
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(raw.split('\r\n').every((l) => l.length <= 998)).toBe(true);
  });
});
