import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// Everything in public/ can be downloaded by anyone, signed in or not.

/** Pictures need no approval. */
const PICTURE = /\.(png|jpe?g|webp|svg|gif|ico)$/i;

/** Every other file in public/ has to be listed here: only add one that is meant for the whole world. */
const APPROVED = new Set([
  'llms.txt', // for AI agents and search engines
  'samples/interior-2bhk-sample.dxf' // sample floor plan, made by scripts/make-sample-dxf.js
]);

export const needsApproval = (file: string) => !PICTURE.test(file) && !APPROVED.has(file);

/** Every file under `dir`, as paths with forward slashes. */
export const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));

const SPREADSHEET = /\.(xls|xlsx|xlsm|xlsb|xltx|ods|fods|numbers|csv|tsv)$/i;

/** Spreadsheets that may be in the repository: test results only, checked to hold no staff, claims or price data. */
const APPROVED_SPREADSHEETS = new Set([
  'QA_REPORTS/FINAL_RELEASE_CERTIFICATION/API_SECURITY_COVERAGE.csv',
  'QA_REPORTS/FINAL_RELEASE_CERTIFICATION/OPEN_FINDINGS.csv',
  'QA_REPORTS/FULL_SYSTEM_QA/API_CONNECTIVITY_REPORT.csv',
  'QA_REPORTS/FULL_SYSTEM_QA/BUG_TRACKER.csv',
  'QA_REPORTS/FULL_SYSTEM_QA/FUNCTIONAL_TEST_REPORT.csv',
  'QA_REPORTS/FULL_SYSTEM_QA/RBAC_PERMISSION_MATRIX.csv',
  'QA_REPORTS/FULL_SYSTEM_QA/ROUTE_COVERAGE.csv',
  'QA_REPORTS/REMEDIATION/MASTER_REMEDIATION_REGISTER.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/ALL_TEST_USERS_AND_ROLES.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/API_BACKEND_VALIDATION_REPORT.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/BROKEN_WORKFLOW_REGISTER.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/CROSS_DEPARTMENT_WORKFLOW_REPORT.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/DEFECT_REGISTER.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/END_TO_END_TEST_EXECUTION.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/MODULE_FUNCTIONAL_TEST_REPORT.csv',
  'QA_REPORTS/ULTIMATE_OPERATIONAL_QA/ROLE_MODULE_PERMISSION_MATRIX.csv'
]);

export const isUnapprovedSpreadsheet = (file: string) => SPREADSHEET.test(file) && !APPROVED_SPREADSHEETS.has(file);
