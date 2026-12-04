import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  const install = () => execFileSync(process.execPath, [bin], { cwd: project, env });
  return { top, project, install };
}

test('the installer creates an executable regular hook', (t) => {
  const { project, install } = fixture(t);
  install();
  const hook = lstatSync(join(project, '.husky', 'pre-commit'));
  assert.ok(hook.isFile());
  assert.ok(hook.mode & 0o100);
});

test('a second install preserves the project hook and formatter config', (t) => {
  const { project, install } = fixture(t);
  install();
  const hook = join(project, '.husky', 'pre-commit');
  const config = join(project, 'lint-staged.config.mjs');
  writeFileSync(hook, '# project hook\n');
  writeFileSync(config, 'export default {};\n');
  install();
  assert.equal(readFileSync(hook, 'utf8'), '# project hook\n');
  assert.equal(readFileSync(config, 'utf8'), 'export default {};\n');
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
