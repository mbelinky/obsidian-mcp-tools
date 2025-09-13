# Fork Notes (mbelinky/obsidian-mcp-tools)

This fork adds native LSP (Content-Length) framing support to the MCP server, so it works out-of-the-box with clients like Codex/Claude without shims.

Key changes:
- Dual-mode stdio transport (NDJSON and LSP) via `MixedStdioServerTransport`.
- `initialize` advertises `capabilities.tools.listChanged = true` to ensure clients request `tools/list` reliably.
- Compatible with multi‑vault configuration (`~/.config/mcp-tools/vaults.json`).

Files:
- `packages/mcp-server/src/shared/mixedStdio.ts`
- `packages/mcp-server/src/features/core/index.ts`

Build:
```
bun install
cd packages/mcp-server
bun run build
```

Resulting binary: `packages/mcp-server/dist/mcp-server`

