# Development

Run `bun install --frozen-lockfile` and `bun run check` at the repository root. The scripts use the pinned Claude Code engine. Use `bun run fmt` to apply formatting.

CI extracts the core declarations from that engine. Only an interactive session generates the full tool records. To check them, start `bunx claude --plugin-dir plugins/<mod>` here and run `bun run typecheck` after the plugin loads. If the types look stale, the first line of `plugins/<mod>/.claude-plugin/types/claude-code/index.d.ts` identifies the engine that wrote them.
