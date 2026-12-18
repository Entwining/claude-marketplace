# Working on the marketplace

Read `plugins/<mod>/AGENTS.md` when present before changing a mod. Register mods in `.claude-plugin/marketplace.json`. Each needs its own README and LICENSE.

Only the plugin directory ships. Keep runtime files and user documentation inside it, development tools and dependencies at the root. A package manifest and lockfile inside a plugin trigger an install on each user's machine. Never commit the generated `.claude-plugin/types/` tree. It includes the machine's MCP tools.

## Changes and checks

- Prefer the mods API, Bun and the standard library. Split code and tests by responsibility within the lint limit. Keep shared test fixtures outside `*.test.ts`.
- Add a guard or fallback for a real session failure or documented engine behavior. Document a synthetic-only gap unless it breaks a user-facing promise.
- Use synthetic fixtures. Keep real inputs, transcripts, hostnames and repository names out of this public repository. Construct credential-shaped strings at runtime.
- For each safeguard you change, remove it, see the test fail and restore it. Keep tests that catch distinct failures. Delete tests for removed behavior.
- Run `bun run check`. When loading a mod from the checkout, also [check the generated tool types](docs/development.md). Add only the fields the mod reads to `tool-results.d.ts` for CI.

## Pull requests and versions

Keep one commit per PR. Its message becomes the squash commit. Use Conventional Commits with the mod name as scope. Split work that needs multiple commits into separate or stacked PRs.

For a change users should receive, update the mod's next `CHANGELOG.md` entry in the same commit. The first change after a release on `main` also increments the patch version in `plugin.json`. Extend that entry until release. Every version change reaches installed users. Stay on 0.0.x until the user declares 1.0.0.

Before editing `.github/renovate.json` or deciding how updates are grouped, delayed or merged, read the shared policy in full with `gh repo read-file skills/renovate/SKILL.md -R Entwining/renovate-config`.
