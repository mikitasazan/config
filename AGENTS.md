# config

Shared lint, format and TypeScript configs for the owner's projects. Read `README.md` first.

## Parallel lanes
- Lane env: none; there is no database or port. Acceptance setup: `mise install`, then `mise exec -- pnpm install --frozen-lockfile --ignore-scripts`.
- Gates: `mise exec -- pnpm test`.
- Merge setup: `mise install`; `mise exec -- pnpm install --frozen-lockfile --ignore-scripts`.
- Merge gates: `mise exec -- pnpm test`.
- A lane never publishes to npm, never pushes tags, never touches another repository.

## Code Review Rules

- When package exports change, resolve the existing extensionless Biome preset paths from a consumer. A renamed file can break consumers even when this package builds.
- Check changes to shared TypeScript presets against consumers with different JSX modes. The consumer must still be able to select its mode.
