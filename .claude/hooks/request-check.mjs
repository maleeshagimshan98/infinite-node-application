/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

/**
 * Claude Code hook: after each turn that changed files, send Claude back to review the change (CLAUDE.md §13.2).
 *
 * `start` runs on UserPromptSubmit and records a snapshot of the working tree. `stop` runs on Stop and takes a new
 * snapshot. When the two differ, it blocks the stop and asks Claude to run the code-reviewer subagent on that diff,
 * at most MAX_REVIEWS_PER_TURN times a turn. A snapshot is a git tree object written through a temporary index, so
 * the repository's own index, branches and stash are never touched.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const MAX_REVIEWS_PER_TURN = 2;
const STATE_DIR = join(tmpdir(), 'claude-request-check');

/**
 * Run a git command in the project directory.
 *
 * @param {string} cwd - The project directory.
 * @param {string[]} args - The git arguments.
 * @param {NodeJS.ProcessEnv} [env] - The environment for git; defaults to this process's environment.
 * @returns {string} The command's standard output, trimmed.
 * @throws {Error} when git is missing or exits with a non-zero code.
 */
function runGit(cwd, args, env = process.env) {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/**
 * Write the working tree, untracked files included and ignored files left out, as a git tree object.
 *
 * @param {string} cwd - The project directory.
 * @param {string} indexFile - The temporary index file to stage into; deleted afterwards.
 * @returns {string} The hash of the tree object.
 * @throws {Error} when a git command fails.
 */
function snapshotWorkingTree(cwd, indexFile) {
  const realIndex = resolve(cwd, runGit(cwd, ['rev-parse', '--git-path', 'index']));
  // Seeding from the real index lets git skip re-hashing every file whose stat data is unchanged.
  if (existsSync(realIndex)) copyFileSync(realIndex, indexFile);
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  try {
    runGit(cwd, ['add', '--all'], env);
    return runGit(cwd, ['write-tree'], env);
  } finally {
    rmSync(indexFile, { force: true });
  }
}

/**
 * Read the hook input that Claude Code sends as JSON on standard input.
 *
 * @returns {{ session_id?: string, cwd?: string }} The parsed input, or an empty object when there is none.
 */
function readHookInput() {
  try {
    return JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Build the message that tells Claude to review the turn's changes before it finishes.
 *
 * @param {string} base - The tree hash at the start of the turn, or at the last review.
 * @param {string} now - The tree hash now.
 * @param {string} files - The changed files, as `git diff --name-status` prints them.
 * @returns {string} The reason Claude receives with the blocked stop.
 */
function buildReviewReason(base, now, files) {
  return [
    `Files changed since the last check:\n${files}`,
    '',
    'Before you finish (CLAUDE.md §13.2), run the code-reviewer subagent on this change. In its prompt:',
    `- name the diff to review: \`git diff ${base} ${now}\`;`,
    "- quote the user's request word for word: every message of theirs that asked for this change, and any design",
    '  they approved.',
    'Then show the user its Request coverage and Not requested tables and its verdict. If you already ran it on',
    'exactly this diff, show those tables again instead of running it twice.',
  ].join('\n');
}

/**
 * Handle one hook event: `start` records the snapshot, `stop` compares and may block the stop.
 *
 * @param {string | undefined} mode - `start` or `stop`, from the command line.
 * @returns {void}
 * @throws {Error} when a git command fails or the state file cannot be read or written.
 */
function main(mode) {
  const input = readHookInput();
  const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const session = String(input.session_id || 'default').replace(/[^\w-]/g, '_');
  mkdirSync(STATE_DIR, { recursive: true });
  const stateFile = join(STATE_DIR, `${session}.json`);
  const indexFile = join(STATE_DIR, `${session}.index`);

  if (mode === 'start') {
    writeFileSync(stateFile, JSON.stringify({ base: snapshotWorkingTree(cwd, indexFile), reviews: 0 }));
    return;
  }
  if (mode !== 'stop' || !existsSync(stateFile)) return;

  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  const now = snapshotWorkingTree(cwd, indexFile);
  if (now === state.base) return;

  const files = runGit(cwd, ['diff', '--name-status', state.base, now]);
  if (state.reviews >= MAX_REVIEWS_PER_TURN) {
    const systemMessage = `request-check: files changed again after ${MAX_REVIEWS_PER_TURN} reviews this turn and were not reviewed:\n${files}`;
    process.stdout.write(JSON.stringify({ systemMessage }));
    return;
  }

  writeFileSync(stateFile, JSON.stringify({ base: now, reviews: state.reviews + 1 }));
  process.stdout.write(JSON.stringify({ decision: 'block', reason: buildReviewReason(state.base, now, files) }));
}

try {
  main(process.argv[2]);
} catch (error) {
  // A failed check must never block the user's prompt or trap Claude: report it and let the turn go on.
  process.stderr.write(`request-check: ${error instanceof Error ? error.message : String(error)}\n`);
}
