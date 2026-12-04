#!/usr/bin/env node
// @mikitasazan/config — install the canonical pre-commit hook into a project.
// Idempotent, no-clobber. Meant to run from the project root via the `prepare`
// script, AFTER husky (e.g. "prepare": "husky && mikitasazan-config-init").
//
// - Writes the pre-commit hook (npx lint-staged) into the directory git ACTUALLY
//   reads hooks from (core.hooksPath), not a hardcoded .husky — a repo that
//   routes hooks elsewhere (e.g. .githooks from git-guards) keeps its own dir.
//   Never clobbers a foreign or existing-linting hook.
// - Creates lint-staged.config.mjs re-exporting the shared preset, if the
//   project has no lint-staged config at all.

import { execFileSync } from 'node:child_process';
import {
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = dirname(dirname(fileURLToPath(import.meta.url))); // package root

// execFile, not exec: no shell, so nothing here can be turned into a command.
const git = (...args) => {
  try {
    return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};

const root = realpathSync(git('rev-parse', '--show-toplevel') || process.cwd());

const log = (m) => console.log(`[mikitasazan-config] ${m}`);
const warn = (m) => console.warn(`[mikitasazan-config] ⚠ ${m}`);

const lstatIfPresent = (path) => {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
};

const isWithinRoot = (path) => {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
};

// Repository paths are contributor-controlled. Create each missing directory
// one component at a time and reject links instead of traversing them.
const ensureHookDirectory = (path) => {
  const rel = relative(root, path);
  let current = root;
  for (const component of rel.split(sep).filter(Boolean)) {
    current = join(current, component);
    let stat = lstatIfPresent(current);
    if (!stat) {
      try {
        mkdirSync(current);
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
      }
      stat = lstatSync(current);
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`refusing symbolic link in hook path: ${current}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`hook path component is not a directory: ${current}`);
    }
  }
};

// O_EXCL makes absence and creation one operation. O_NOFOLLOW additionally
// rejects a final link where the platform supports it; all writes and mode
// changes use the descriptor returned by that operation.
const createFileExclusive = (path, content, finalMode) => {
  let fd;
  try {
    const noFollow = constants.O_NOFOLLOW ?? 0;
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow, finalMode ?? 0o666);
    writeFileSync(fd, content);
    if (finalMode !== undefined) fchmodSync(fd, finalMode);
    return true;
  } catch (error) {
    if (fd === undefined && error?.code === 'EEXIST') return false;
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
};

// --- hook directory: whatever git really reads, not an assumption ---
// core.hooksPath wins over the default. Husky sets it to .husky/_; git-guards
// sets it to .githooks. Writing to .husky when git reads .githooks (or the other
// way round) installs a hook that never runs — a silent no-op.
const hooksPath = git('config', 'core.hooksPath');
const usesHusky = resolve(root, hooksPath) === join(root, '.husky', '_');
const hookDir = hooksPath && !usesHusky
  ? (isAbsolute(hooksPath) ? hooksPath : resolve(root, hooksPath))
  : join(root, '.husky');

// A repo can end up with hooks in a dir git no longer reads: husky rewrites
// core.hooksPath on every `npm install`, so an earlier .githooks setup (branch
// protection, commit-msg convention) goes quiet without any error. Say so.
const strandedDir = join(root, '.githooks');
if (usesHusky && lstatIfPresent(strandedDir)?.isDirectory() && readdirSync(strandedDir).length > 0) {
  warn(`core.hooksPath points at husky (${hooksPath}), but .githooks/ still holds hooks — those are NOT running.`);
  warn('Husky hijacks core.hooksPath. Drop `husky` from the `prepare` script and run: git config core.hooksPath .githooks');
}

// --- pre-commit hook (no-clobber) ---
function installHook() {
  if (!isWithinRoot(hookDir)) {
    warn('shared hook directory is managed outside this project — left as is');
    return;
  }
  ensureHookDirectory(hookDir);
  const preCommit = join(hookDir, 'pre-commit');
  const preCommitStat = lstatIfPresent(preCommit);
  if (preCommitStat?.isSymbolicLink()) {
    throw new Error(`refusing symbolic link at hook destination: ${preCommit}`);
  } else if (preCommitStat?.isFile()) {
    const cur = readFileSync(preCommit, 'utf8');
    if (/lint-staged|npm run lint|biome|eslint/.test(cur)) {
      log('pre-commit already lints — left as is');
    } else {
      log('existing pre-commit found (no lint) — not modified; add `npx lint-staged` if you want it');
    }
  } else if (preCommitStat) {
    warn('pre-commit is not a regular file — left as is');
  } else {
    const hook = readFileSync(join(pkgDir, 'husky', 'pre-commit'));
    if (createFileExclusive(preCommit, hook, 0o755)) {
      log(`installed ${preCommit.replace(`${root}/`, '')} (npx lint-staged)`);
    } else {
      log('pre-commit appeared during initialization — left as is');
    }
  }
}
installHook();

// --- lint-staged config (only if the project has none) ---
const pkgJsonPath = join(root, 'package.json');
let hasLsInPkg = false;
if (existsSync(pkgJsonPath)) {
  try { hasLsInPkg = !!JSON.parse(readFileSync(pkgJsonPath, 'utf8'))['lint-staged']; } catch { /* ignore */ }
}
const generatedConfig = join(root, 'lint-staged.config.mjs');
const generatedConfigStat = lstatIfPresent(generatedConfig);
if (generatedConfigStat?.isSymbolicLink()) {
  throw new Error(`refusing symbolic link at lint-staged destination: ${generatedConfig}`);
}
const lsConfigExists = generatedConfigStat || ['lint-staged.config.js', 'lint-staged.config.cjs', '.lintstagedrc.json', '.lintstagedrc.mjs']
  .some((f) => existsSync(join(root, f)));

if (!hasLsInPkg && !lsConfigExists) {
  const config = "export { default } from '@mikitasazan/config/lint-staged';\n";
  if (createFileExclusive(generatedConfig, config)) {
    log('created lint-staged.config.mjs (re-exports the shared preset)');
  } else {
    log('lint-staged config appeared during initialization — left as is');
  }
} else {
  log('lint-staged config already present — left as is');
}
