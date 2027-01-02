// "Database update needed": fails a pull request that adds or changes a file in
// db/migrations until someone has run the migration and added the label
// `migration-applied`. Run by .github/workflows/database-update.yml.
//
// An approval covers only the migrations it was given for: a push that adds or
// changes a migration takes the label off again.
const { execFileSync } = require('node:child_process');

const LABEL = 'migration-applied';
const FOLDER = 'db/migrations';

/** Migration files added, changed or renamed between two commits (`range` is a..b or a...b). */
function migrationsIn(range, cwd = process.cwd()) {
  const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=ACMRT', range, '--', FOLDER], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return out.split('\n').map((f) => f.trim()).filter((f) => f.endsWith('.js')).sort();
}

/**
 * The pull request's migrations that this push added or changed. Migrations that
 * came in by merging the base branch are not the pull request's own. When the
 * previous commit is gone (force push), every one of them counts as changed.
 */
function changedByPush(migrations, before, head, cwd) {
  try {
    const pushed = new Set(migrationsIn(`${before}..${head}`, cwd));
    return migrations.filter((f) => pushed.has(f));
  } catch {
    return migrations;
  }
}

/**
 * @param event  { action, before, base, head, baseChanged }
 * @param labels { has(): Promise<boolean>, remove(): Promise<void> } for LABEL on this pull request
 */
async function checkMigrations(event, labels, cwd) {
  const migrations = migrationsIn(`${event.base}...${event.head}`, cwd);
  if (migrations.length === 0) return { ok: true, migrations, labelRemoved: false, message: 'No database update in this pull request.' };

  const list = migrations.map((f) => `  - ${f}`).join('\n');
  let labelled = await labels.has();
  let labelRemoved = false;
  // Reopened, or pointed at another branch: what the label was given for is not known, so it goes too.
  const unknown = event.action === 'reopened' || Boolean(event.baseChanged);
  const pushed = event.action === 'synchronize' && changedByPush(migrations, event.before, event.head, cwd).length > 0;
  if (labelled && (unknown || pushed)) {
    await labels.remove();
    labelled = false;
    labelRemoved = true;
  }
  if (labelled) return { ok: true, migrations, labelRemoved, message: `Marked as applied (${LABEL}):\n${list}` };
  const why = labelRemoved ? `The migrations may have changed since they were approved, so the label "${LABEL}" was removed.\n` : '';
  return {
    ok: false,
    migrations,
    labelRemoved,
    message: `${why}Database update needed before this is merged:\n${list}\nRun the migrations, then add the label "${LABEL}" to this pull request.`
  };
}

/** The label on one pull request, through the GitHub API. Any failure stops the check, which then fails. */
function githubLabel({ repository, number, token, api = 'https://api.github.com' }) {
  const url = `${api}/repos/${repository}/issues/${number}/labels`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  return {
    async has() {
      const res = await fetch(`${url}?per_page=100`, { headers });
      if (!res.ok) throw new Error(`Could not read the labels (${res.status}).`);
      return (await res.json()).some((l) => l.name === LABEL);
    },
    async remove() {
      const res = await fetch(`${url}/${encodeURIComponent(LABEL)}`, { method: 'DELETE', headers });
      if (!res.ok && res.status !== 404) throw new Error(`Could not remove the label "${LABEL}" (${res.status}). Remove it by hand.`);
    }
  };
}

async function main() {
  const payload = JSON.parse(require('node:fs').readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = payload.pull_request;
  const result = await checkMigrations(
    { action: payload.action, before: payload.before, base: pr.base.sha, head: pr.head.sha, baseChanged: Boolean(payload.changes?.base) },
    githubLabel({ repository: process.env.GITHUB_REPOSITORY, number: pr.number, token: process.env.GITHUB_TOKEN })
  );
  console.log(result.message);
  if (!result.ok) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`The migration check could not finish: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { LABEL, checkMigrations, githubLabel, migrationsIn };
