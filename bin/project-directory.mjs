import { statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

// Accept aliases for the root and preserve the components below it for inspection.
export function projectDirectory(root, path) {
  const candidate = resolve(root, path);
  const rel = relative(root, candidate);
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)) return candidate;
  const project = statSync(root);
  let parent = candidate;
  while (parent !== dirname(parent)) {
    let entry;
    try {
      entry = statSync(parent, { throwIfNoEntry: false });
    } catch {
      return null;
    }
    if (entry && entry.dev === project.dev && entry.ino === project.ino) {
      return resolve(root, relative(parent, candidate));
    }
    parent = dirname(parent);
  }
  return null;
}
