import { sniffContentType } from '../fileStorage';

// Resume files: what we accept, and the plain text the AI analysis reads.
//
// The file's own bytes decide its type (lib/fileStorage.ts sniffContentType),
// never the browser's claimed MIME type, and the extension must agree with
// them — a .pdf that is really a zip is refused.

export const RESUME_MAX_BYTES = 5 * 1024 * 1024;
export const RESUME_EXTENSIONS = ['pdf', 'doc', 'docx'] as const;
export type ResumeKind = (typeof RESUME_EXTENSIONS)[number];

/** Text kept for analysis and preview. A CV longer than this is not a CV. */
export const RESUME_TEXT_MAX = 40_000;

export interface CheckedResume {
  kind: ResumeKind;
  /** The type stored and served (sniffed). */
  contentType: string;
  /** A filesystem-safe name that keeps the original's extension. */
  safeName: string;
}

/** Pure — exported for tests. Returns a reason string on refusal. */
export function checkResume(name: string, bytes: Buffer): CheckedResume | string {
  if (!bytes.length) return 'The resume file is empty.';
  if (bytes.length > RESUME_MAX_BYTES) return 'The resume must be 5 MB or smaller.';
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!(RESUME_EXTENSIONS as readonly string[]).includes(ext)) return 'Upload your resume as a PDF, DOC or DOCX file.';
  const sniffed = sniffContentType(bytes);
  const ok =
    (ext === 'pdf' && sniffed === 'application/pdf') ||
    (ext === 'docx' && sniffed === 'application/zip' && bytes.includes(Buffer.from('word/'))) ||
    (ext === 'doc' && sniffed === 'application/octet-stream');
  if (!ok || !sniffed) return 'That file does not look like a real PDF, DOC or DOCX document.';
  const base = name
    .replace(/\.[^.]+$/, '')
    .normalize('NFKD')
    .replace(/[^\w\s.-]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 80) || 'resume';
  return { kind: ext as ResumeKind, contentType: sniffed, safeName: `${base}.${ext}` };
}

/** Collapses the whitespace extraction leaves behind without losing line structure. Pure. */
export function tidyText(text: string): string {
  return text
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, RESUME_TEXT_MAX);
}

async function pdfText(bytes: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

async function docxText(bytes: Buffer): Promise<string> {
  const mammoth = await import('mammoth');
  const extract = (mammoth as unknown as { extractRawText: (input: { buffer: Buffer }) => Promise<{ value: string }> }).extractRawText
    ?? (mammoth as unknown as { default: { extractRawText: (input: { buffer: Buffer }) => Promise<{ value: string }> } }).default.extractRawText;
  const result = await extract({ buffer: bytes });
  return result.value;
}

async function docText(bytes: Buffer): Promise<string> {
  const mod = (await import('word-extractor')) as unknown as { default?: new () => WordExtractorLike } & (new () => WordExtractorLike);
  const Extractor = (mod.default ?? mod) as new () => WordExtractorLike;
  const doc = await new Extractor().extract(bytes);
  return [doc.getBody(), doc.getFootnotes?.() ?? '', doc.getTextboxes?.({ includeHeadersAndFooters: false }) ?? ''].join('\n');
}

interface WordExtractorLike {
  extract(input: Buffer): Promise<{ getBody(): string; getFootnotes?(): string; getTextboxes?(options?: { includeHeadersAndFooters?: boolean }): string }>;
}

/**
 * Plain text of a resume, or '' when none can be read (a scanned PDF with no
 * text layer, a damaged file). Never throws: the caller records why the AI
 * could not run and HR reviews the file by hand.
 */
export async function extractResumeText(kind: ResumeKind, bytes: Buffer): Promise<string> {
  try {
    const raw = kind === 'pdf' ? await pdfText(bytes) : kind === 'docx' ? await docxText(bytes) : await docText(bytes);
    return tidyText(raw || '');
  } catch (error) {
    console.warn('[hiring] resume text extraction failed:', error instanceof Error ? error.message : error);
    return '';
  }
}

export function resumeKindFromName(name: string): ResumeKind | null {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return (RESUME_EXTENSIONS as readonly string[]).includes(ext) ? (ext as ResumeKind) : null;
}
