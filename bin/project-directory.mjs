import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

// Resolve existing parent directories before adding the missing suffix.
// Keep Git's path semantics when a parent step follows a symbolic link.
export function projectDirectory(root, path) {
  let parent = isAbsolute(path) ? path : `${root}${sep}${path}`;
  const missing = [];
  for (;;) {
    try {
      const actual = realpathSync.native(parent);
      const rel = relative(root, actual);
      if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) return null;
      return join(actual, ...missing);
    } catch (error) {
      if (error?.code !== 'ENOENT') return null;
    }

    const component = basename(parent);
    const previous = dirname(parent);
    if (component === '..' || previous === parent) return null;
    missing.unshift(component);
    parent = previous;
  }
}
