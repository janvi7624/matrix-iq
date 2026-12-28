// word-extractor (legacy .doc text) ships no types. Only what lib/hiring/resumeText.ts uses.
declare module 'word-extractor' {
  interface ExtractedDocument {
    getBody(): string;
    getFootnotes(): string;
    getTextboxes(options?: { includeHeadersAndFooters?: boolean; includeBody?: boolean }): string;
  }
  class WordExtractor {
    extract(source: string | Buffer): Promise<ExtractedDocument>;
  }
  export = WordExtractor;
}
