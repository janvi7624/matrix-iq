import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Embeds the app's own images (the MatrixIQ logo in every header) INTO the
// email as inline attachments, referenced by cid:. Outlook and Gmail block
// remote images from senders they don't trust yet — the reason the header
// showed a broken-image box — but show inline attachments straight away.
//
// Only <img> tags pointing at a file in public/ on the app's own origin
// (APP_URL) are embedded. Anything else (another organization's logo hosted
// elsewhere, festival banners) is left as a link. If a file cannot be read
// the tag is left untouched, so the worst case is the old behaviour.

export interface InlineImage {
  cid: string;
  filename: string;
  contentType: string;
  data: Buffer;
}

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif'
};

/** The public/ file an image URL refers to, or null when it is not one of ours. */
export function localPublicPath(src: string, appUrl: string): string | null {
  if (!appUrl) return null;
  let url: URL;
  let base: URL;
  try {
    url = new URL(src);
    base = new URL(appUrl);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) return null;
  const pathname = decodeURIComponent(url.pathname);
  if (pathname.includes('..') || !CONTENT_TYPES[path.extname(pathname).toLowerCase()]) return null;
  return pathname.replace(/^\/+/, '');
}

export async function embedLocalImages(
  html: string,
  appUrl: string = process.env.APP_URL || '',
  readPublic: (relative: string) => Promise<Buffer> = (relative) => readFile(path.join(process.cwd(), 'public', relative))
): Promise<{ html: string; images: InlineImage[] }> {
  const images: InlineImage[] = [];
  const bySrc = new Map<string, string>();
  const srcs = new Set<string>();
  for (const m of html.matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/gi)) srcs.add(m[1]);

  for (const rawSrc of srcs) {
    const src = rawSrc.replace(/&amp;/g, '&');
    const relative = localPublicPath(src, appUrl);
    if (!relative) continue;
    let data: Buffer;
    try {
      data = await readPublic(relative);
    } catch {
      continue;
    }
    const filename = path.basename(relative);
    const cid = `${filename.replace(/[^A-Za-z0-9.-]/g, '')}.${randomUUID()}@matrixiq`;
    images.push({ cid, filename, contentType: CONTENT_TYPES[path.extname(filename).toLowerCase()], data });
    bySrc.set(rawSrc, cid);
  }

  if (!images.length) return { html, images };
  const out = html.replace(/(<img\b[^>]*?\ssrc=")([^"]+)(")/gi, (all, pre, src, post) =>
    bySrc.has(src) ? `${pre}cid:${bySrc.get(src)}${post}` : all
  );
  return { html: out, images };
}

function b64Lines(data: Buffer | string): string {
  const b64 = Buffer.from(data).toString('base64');
  return b64.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

/** A complete MIME message: related(alternative(text, html), images…). */
export function buildRawMime(input: {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text?: string;
  images: InlineImage[];
}): string {
  const related = `rel_${randomUUID()}`;
  const alt = `alt_${randomUUID()}`;
  const lines: string[] = [
    `From: ${input.from}`,
    `To: ${input.to.join(', ')}`,
    `Subject: ${encodeHeader(input.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/related; boundary="${related}"; type="multipart/alternative"`,
    '',
    `--${related}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    ''
  ];
  if (input.text) {
    lines.push(`--${alt}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64Lines(input.text));
  }
  lines.push(`--${alt}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64Lines(input.html), `--${alt}--`);
  for (const img of input.images) {
    lines.push(
      `--${related}`,
      `Content-Type: ${img.contentType}; name="${img.filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-ID: <${img.cid}>`,
      `Content-Disposition: inline; filename="${img.filename}"`,
      '',
      b64Lines(img.data)
    );
  }
  lines.push(`--${related}--`, '');
  return lines.join('\r\n');
}
