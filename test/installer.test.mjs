import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const bin = resolve('bin/init-hooks.mjs');
test('a second install preserves the project hook and formatter config', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'package-init-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const install = () => execFileSync(process.execPath, [bin], { cwd: project });
  install();
  const hook = join(project, '.husky', 'pre-commit');
  const config = join(project, 'lint-staged.config.mjs');
  assert.ok(statSync(hook).mode & 0o100);
  writeFileSync(hook, '# project hook\n');
  writeFileSync(config, 'export default {};\n');
  install();
  assert.equal(readFileSync(hook, 'utf8'), '# project hook\n');
  assert.equal(readFileSync(config, 'utf8'), 'export default {};\n');
});
