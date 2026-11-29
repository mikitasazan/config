# config

Shared lint, format and TypeScript configs for the owner's projects. Read `README.md` first.

## Parallel lanes
- Lane env: none; there is no database or port. Acceptance setup: `mise install`, then `mise exec -- pnpm install --frozen-lockfile --ignore-scripts`.
- Gates: `mise exec -- pnpm test`.
- Merge setup: `mise install`; `mise exec -- pnpm install --frozen-lockfile --ignore-scripts`.
- Merge gates: `mise exec -- pnpm test`.
- A lane never publishes to npm, never pushes tags, never touches another repository.
