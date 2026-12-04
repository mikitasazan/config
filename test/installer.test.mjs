import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { projectDirectory } from '../bin/project-directory.mjs';

const bin = resolve('bin/init-hooks.mjs');
function fixture(t) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'package-init-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const project = join(top, 'consumer');
  mkdirSync(project);
  const env = { PATH: process.env.PATH, HOME: top, GIT_CONFIG_NOSYSTEM: '1' };
  execFileSync('git', ['init', '-q'], { cwd: project, env });
  const install = (...args) => execFileSync(process.execPath, [...args, bin], {
    cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { top, project, env, install };
}

test('the installer creates an executable regular hook', (t) => {
  const { project, install } = fixture(t);
  install();
  const hook = lstatSync(join(project, '.husky', 'pre-commit'));
  assert.ok(hook.isFile());
  assert.equal(hook.mode & 0o777, 0o755);
});

test('a second install preserves the project hook and formatter config', (t) => {
  const { project, install } = fixture(t);
  const hooks = join(project, '.husky');
  mkdirSync(hooks);
  const hook = join(hooks, 'pre-commit');
  const config = join(project, 'lint-staged.config.mjs');
  const mode = 0o700 & ~process.umask();
  writeFileSync(hook, '# project hook\n', { flag: 'wx', mode });
  writeFileSync(config, 'export default {};\n');
  install();
  install();
  assert.equal(readFileSync(hook, 'utf8'), '# project hook\n');
  assert.equal(lstatSync(hook).mode & 0o777, mode);
  assert.equal(readFileSync(config, 'utf8'), 'export default {};\n');
});

test('a failed write leaves no partial hook and a retry installs it', (t) => {
  const { top, project, install } = fixture(t);
  const failure = join(top, 'write-failure.mjs');
  writeFileSync(failure, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';

    const write = fs.writeFileSync;
    fs.writeFileSync = (descriptor) => {
      write(descriptor, '#');
      throw new Error('test disk write failure');
    };
    syncBuiltinESMExports();
  `);

  const hook = join(project, '.husky', 'pre-commit');
  assert.throws(() => install('--import', failure), /test disk write failure/);
  assert.equal(existsSync(hook), false);
  assert.deepEqual(readdirSync(join(project, '.husky')), []);
  install();
  assert.equal(lstatSync(hook).isFile(), true);
  assert.ok(lstatSync(hook).mode & 0o100);
});

test('installation works on a filesystem that rejects hard links', (t) => {
  const { top, project, install } = fixture(t);
  const noLinks = join(top, 'no-hard-links.mjs');
  writeFileSync(noLinks, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';

    fs.linkSync = () => {
      throw Object.assign(new Error('test filesystem has no hard links'), { code: 'ENOTSUP' });
    };
    syncBuiltinESMExports();
  `);

  install('--import', noLinks);
  assert.equal(lstatSync(join(project, '.husky', 'pre-commit')).mode & 0o777, 0o755);
  assert.ok(existsSync(join(project, 'lint-staged.config.mjs')));
  assert.deepEqual(readdirSync(join(project, '.husky')), ['pre-commit']);
});

test('linked project files and a shared hooks directory stay intact', (t) => {
  const { project, install } = fixture(t);
  const shared = join(project, 'shared-hooks');
  mkdirSync(shared);
  symlinkSync(shared, join(project, '.husky'), 'dir');
  writeFileSync(join(project, 'preset.mjs'), 'export default {};\n');
  symlinkSync('preset.mjs', join(project, 'lint-staged.config.mjs'));
  install();
  assert.equal(existsSync(join(shared, 'pre-commit')), false);
  assert.equal(readFileSync(join(project, 'preset.mjs'), 'utf8'), 'export default {};\n');
});

test('a custom hook may use a project alias, and shared directories are skipped', (t) => {
  const { top, project } = fixture(t);
  symlinkSync(project, join(top, 'alias'), 'dir');
  assert.equal(projectDirectory(project, join(top, 'alias', 'hooks')), join(project, 'hooks'));
  assert.equal(projectDirectory(project, join(top, 'shared')), null);
});

test('the installer leaves an explicitly shared hook directory intact', (t) => {
  const { top, project, env } = fixture(t);
  const shared = join(top, 'shared');
  mkdirSync(shared);
  appendFileSync(join(project, '.git', 'config'), `[core]\n\thooksPath = ${JSON.stringify(shared)}\n`);

  const install = spawnSync(process.execPath, [bin], { cwd: project, env, encoding: 'utf8' });
  assert.equal(install.status, 0, install.stderr);
  assert.match(install.stderr, /skipped hook installation/);
  assert.deepEqual(readdirSync(shared), []);
  assert.ok(existsSync(join(project, 'lint-staged.config.mjs')));
});

test('configured paths follow project-local directory links before parent steps', (t) => {
  const { project } = fixture(t);
  const target = join(project, 'tools', 'nested');
  mkdirSync(target, { recursive: true });
  symlinkSync(target, join(project, 'linked-tools'), 'dir');

  assert.equal(projectDirectory(project, 'linked-tools'), target);
  assert.equal(projectDirectory(project, 'linked-tools/../hooks'), join(project, 'tools', 'hooks'));
});

test('configured Husky hooks use the project-owned directory behind a link', (t) => {
  for (const hooksPath of ['./.husky/_', 'existing/../.husky/_', '.husky/./_', '.husky/_/.', '.husky/dispatcher']) {
    const { project, install } = fixture(t);
    const managed = join(project, 'managed-hooks');
    mkdirSync(join(managed, '_'), { recursive: true });
    mkdirSync(join(project, 'existing'));
    symlinkSync(managed, join(project, '.husky'), 'dir');
    symlinkSync(join(managed, '_'), join(managed, 'dispatcher'), 'dir');
    appendFileSync(join(project, '.git', 'config'), `[core]\n\thooksPath = ${hooksPath}\n`);

    install();
    assert.ok(lstatSync(join(managed, 'pre-commit')).isFile());
    assert.equal(existsSync(join(managed, '_', 'pre-commit')), false);
  }
});

test('switching to Husky reports project-owned hooks left behind a directory link', (t) => {
  const { project, env } = fixture(t);
  const oldHooks = join(project, 'old-hooks');
  mkdirSync(oldHooks);
  writeFileSync(join(oldHooks, 'pre-commit'), '# existing project hook\n');
  symlinkSync(oldHooks, join(project, '.githooks'), 'dir');
  appendFileSync(join(project, '.git', 'config'), '[core]\n\thooksPath = .husky/_\n');

  const install = spawnSync(process.execPath, [bin], { cwd: project, env, encoding: 'utf8' });
  assert.equal(install.status, 0, install.stderr);
  assert.match(install.stderr, /\.githooks\/ still holds hooks/);
});

test('switching to Husky does not warn about a link to the active hook directory', (t) => {
  const { project, env } = fixture(t);
  const husky = join(project, '.husky');
  mkdirSync(husky);
  symlinkSync(husky, join(project, '.githooks'), 'dir');
  writeFileSync(join(husky, 'pre-commit'), '# active project hook\n');
  appendFileSync(join(project, '.git', 'config'), '[core]\n\thooksPath = .husky/_\n');

  const install = spawnSync(process.execPath, [bin], { cwd: project, env, encoding: 'utf8' });
  assert.equal(install.status, 0, install.stderr);
  assert.doesNotMatch(install.stderr, /\.githooks\/ still holds hooks/);
});

test('an existing hook linked to a project script stays installed', (t) => {
  const { project, install } = fixture(t);
  const hooks = join(project, '.husky');
  mkdirSync(hooks);
  writeFileSync(join(project, 'check.sh'), '# team check\n');
  symlinkSync('../check.sh', join(hooks, 'pre-commit'));
  install();
  assert.equal(readFileSync(join(hooks, 'pre-commit'), 'utf8'), '# team check\n');
  assert.ok(existsSync(join(project, 'lint-staged.config.mjs')));
});
