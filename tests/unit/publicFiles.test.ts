import { join } from 'node:path';
import { expect, it } from 'vitest';
import { filesIn, needsApproval } from '../helpers/publicFiles';

it('public/ holds only pictures and approved files', () => {
  const files = filesIn(join(__dirname, '..', '..', 'public'));
  expect(files).toContain('llms.txt');
  expect(
    files.filter(needsApproval),
    'Anyone can download files in public/. Serve this one from a route that checks who is asking, or approve it in tests/helpers/publicFiles.ts.'
  ).toEqual([]);
});

it('a spreadsheet, CSV or document needs approval, wherever it is and however it is named', () => {
  for (const file of ['a.xlsx', 'a.XLS', 'x/a.csv', 'a.tsv', 'a.pdf', 'a.docx', 'a.pptx', 'a.ods', 'a.json', 'a.js', 'a.md', 'a.txt', 'a.zip', 'a', 'a.png.csv', 'x/llms.txt']) expect(needsApproval(file), file).toBe(true);
  for (const file of ['a.png', 'x/a.JPG', 'llms.txt']) expect(needsApproval(file), file).toBe(false);
});
