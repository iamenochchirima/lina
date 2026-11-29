# Project guidance

Lina is a personal AI agent implemented in TypeScript on Node.js 24.

## Conventions

- Keep dependencies minimal; prefer standard Node.js and Web APIs.
- Use `npm run typecheck` and `npm test` before committing.
- Never commit `.env`, API keys, or runtime state.
- Tag releases with standard semver (`v0.0.1`, `v0.0.2`, …) and bump
  `package.json` to match.
- Pushing, opening a pull request, and releasing require explicit authorization.
