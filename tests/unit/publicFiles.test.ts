import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { filesIn, isUnapprovedSpreadsheet, needsApproval } from '../helpers/publicFiles';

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

it('the repository holds no spreadsheet that is not on the approved list', () => {
  const files = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: join(__dirname, '..', '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0');
  expect(files.length).toBeGreaterThan(1000);
  expect(
    files.filter(isUnapprovedSpreadsheet),
    'Staff lists, claims and internal prices do not belong in the repository. If this file holds none of them, approve it in tests/helpers/publicFiles.ts.'
  ).toEqual([]);
});

it('finds a spreadsheet in any folder', () => {
  for (const file of ['missing-bills.csv', 'docs/source-files/a.xlsx', 'QA_REPORTS/new.csv', 'lib/data/a.XLSM', 'a/b.ods', 'a.tsv']) expect(isUnapprovedSpreadsheet(file), file).toBe(true);
  for (const file of ['lib/csv.ts', 'docs/a.md']) expect(isUnapprovedSpreadsheet(file), file).toBe(false);
});
