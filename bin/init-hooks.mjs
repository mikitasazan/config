#!/usr/bin/env node
// @mikitasazan/config — install the canonical pre-commit hook into a project.
// Idempotent, no-clobber. Meant to run from the project root via the `prepare`
// script, AFTER husky (e.g. "prepare": "husky && mikitasazan-config-init").
//
// - Writes the pre-commit hook (npx lint-staged) into the directory git ACTUALLY
//   reads hooks from (core.hooksPath), not a hardcoded .husky — a repo that
//   routes hooks elsewhere (e.g. .githooks from git-guards) keeps its own dir.
//   Shared hook directories and existing hook files stay under their owner's control.
// - Creates lint-staged.config.mjs re-exporting the shared preset, if the
//   project has no lint-staged config at all.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fchmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { projectDirectory } from './project-directory.mjs';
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
const rootStat = lstatSync(root);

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

const sameDirectory = (expected, actual) => (
  actual.isDirectory() && expected.dev === actual.dev && expected.ino === actual.ino
);

const enterProject = () => {
  process.chdir(root);
  if (!sameDirectory(rootStat, lstatSync('.'))) {
    throw new Error('Project directory changed during initialization');
  }
};

// Keep each operation relative to its checked directory. The working directory
// stays attached to that directory if another process replaces its pathname.
const enterHookDirectory = (path) => {
  for (const component of relative(root, path).split(sep).filter(Boolean)) {
    let stat = lstatIfPresent(component);
    if (!stat) {
      try {
        mkdirSync(component);
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
      }
      stat = lstatIfPresent(component);
    }
    if (!stat?.isDirectory()) return false;
    try {
      process.chdir(component);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
      throw error;
    }
    if (!sameDirectory(stat, lstatSync('.'))) return false;
  }
  return true;
};

// Publish only after the content and mode are ready. A hard link adds a name
// in one operation and leaves an existing destination intact.
const noHardLinks = new Set(['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV']);
const createFileExclusive = (path, content, finalMode) => {
  const file = `.config-init-${randomUUID()}`;
  const fd = openSync(file, 'wx', finalMode ?? 0o666);
  try {
    try {
      writeFileSync(fd, content);
      if (finalMode !== undefined) fchmodSync(fd, finalMode);
    } finally {
      closeSync(fd);
    }
    try {
      try {
        linkSync(file, path);
      } catch (error) {
        if (!noHardLinks.has(error?.code)) throw error;
        // Some filesystems reject hard links. Copy exclusively from the prepared file.
        copyFileSync(file, path, constants.COPYFILE_EXCL);
      }
    } catch (error) {
      if (error?.code === 'EEXIST') return false;
      throw error;
    }
    return true;
  } finally {
    rmSync(file, { force: true });
  }
};

// --- hook directory: whatever git really reads, not an assumption ---
// core.hooksPath wins over the default. Husky sets it to .husky/_; git-guards
// sets it to .githooks. Writing to .husky when git reads .githooks (or the other
// way round) installs a hook that never runs — a silent no-op.
const hooksPath = git('config', 'core.hooksPath');
const expandedHooksPath = hooksPath && git('config', '--path', 'core.hooksPath');
const localHooks = expandedHooksPath ? projectDirectory(root, expandedHooksPath) : null;
const defaultHooks = join(root, '.husky');
let configuredDir = expandedHooksPath;
while (basename(configuredDir) === '.' && dirname(configuredDir) !== configuredDir) {
  configuredDir = dirname(configuredDir);
}
// Compare the real directories so equivalent Git paths and the project's own
// aliases select the same hook location. Husky loads its script from the parent.
const configuredParent = localHooks && projectDirectory(root, dirname(configuredDir));
const usesHusky = localHooks !== null && localHooks === projectDirectory(root, join(defaultHooks, '_')) &&
  configuredParent === projectDirectory(root, defaultHooks);
const hookDir = hooksPath ? (usesHusky ? configuredParent : localHooks) : defaultHooks;

// A repo can end up with hooks in a dir git no longer reads: husky rewrites
// core.hooksPath on every `npm install`, so an earlier .githooks setup (branch
// protection, commit-msg convention) goes quiet without any error. Say so.
const strandedDir = usesHusky && projectDirectory(root, '.githooks');
if (strandedDir && strandedDir !== localHooks && strandedDir !== hookDir &&
    lstatIfPresent(strandedDir)?.isDirectory() && readdirSync(strandedDir).length > 0) {
  warn(`core.hooksPath points at husky (${hooksPath}), but .githooks/ still holds hooks — those are NOT running.`);
  warn('Husky hijacks core.hooksPath. Drop `husky` from the `prepare` script and run: git config core.hooksPath .githooks');
}

// --- pre-commit hook (no-clobber) ---
function installHook() {
  enterProject();
  if (!hookDir || !enterHookDirectory(hookDir)) {
    warn('skipped hook installation: check the project hook path');
    return;
  }
  const preCommit = 'pre-commit';
  const preCommitStat = lstatIfPresent(preCommit);
  if (preCommitStat) {
    log('existing pre-commit left as is');
  } else {
    const hook = readFileSync(join(pkgDir, 'husky', 'pre-commit'));
    if (createFileExclusive(preCommit, hook, 0o755)) {
      log(`installed ${join(relative(root, hookDir), preCommit)} (npx lint-staged)`);
    } else {
      log('pre-commit appeared during initialization — left as is');
    }
  }
}
installHook();

// --- lint-staged config (only if the project has none) ---
enterProject();
const pkgJsonPath = 'package.json';
let hasLsInPkg = false;
if (existsSync(pkgJsonPath)) {
  try { hasLsInPkg = !!JSON.parse(readFileSync(pkgJsonPath, 'utf8'))['lint-staged']; } catch { /* ignore */ }
}
const generatedConfig = 'lint-staged.config.mjs';
const generatedConfigStat = lstatIfPresent(generatedConfig);
const lsConfigExists = generatedConfigStat || ['lint-staged.config.js', 'lint-staged.config.cjs', '.lintstagedrc.json', '.lintstagedrc.mjs']
  .some((f) => existsSync(f));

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
