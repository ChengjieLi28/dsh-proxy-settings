# Changelog

## 0.1.2 — 2026-12-27

- Support for DSH `0.4.0-rc.1`: the plugin now declares `engines.dsh: ^0.4.0-rc.1` and peer dependencies on the 0.4.0 packages, and was verified against the running 0.4.0-rc.1 Web composition.
- No plugin behavior change and no data migration. Every surface this plugin uses is unchanged in 0.4.0: `ctx.tools.register(tool)` and the `defineTool` options, the `/api` exact Fetch route (`connection.fetch.register`), the `settings.section` + `settings.section.icon` slots, the client locale seat (`locale:` → `t` prop), the React 19 client, the shipped `@deepseek-ai/dsh-http-proxy` engine, and `writeFileAtomic` / `resolveDshHome`. The upgrade guides from v0.3.0-rc.1 through v0.4.0-alpha.3 change none of these (associated service keys, `std:timer`, listener options, LLM type maps, and the workspace/session/forge/agent changes do not apply to this plugin).
- 0.1.1 remains the last release for DSH 0.3.x.

## 0.1.1 — 2026-12-13

First public release.

- **Settings → Network proxy** page: enable the proxy, enter the URL, pick a scope, save. The change applies immediately without a restart, and the page shows live status (engine, plugin downloads, DSH requests, diagnostics), a bypass list, and a connection test.
- Plugin installs and updates follow the setting: DSH starts pnpm and git as child processes that inherit the published proxy environment, so downloads use the proxy while DSH's own request routing stays under the user's control.
- Two scopes. **Plugin downloads only** (default) publishes one spelling of each proxy variable with the loopback bypass merged into `NO_PROXY`, so Windows children keep a case-insensitive environment intact. **All DSH requests** additionally installs the shipped `@deepseek-ai/dsh-http-proxy` policy as the process-wide dispatcher, routing the plugin market, model calls, and web requests through the proxy; on Windows children then carry both letter-cases, which some scripts (such as PowerShell `Start-Process`) reject, and the page says so.
- `proxy_settings` agent tool (`get` / `set` / `off` / `test`) over the same setting. Mutating actions are refused for delegated subagents, and agent-facing text masks proxy credentials.
- Robustness: atomic `network-proxy.json` store that survives corruption and invalid values (proxy stays off and the page explains why), launch-environment `NO_PROXY` entries merged rather than dropped, the connection test serialized with saves, partial applies rolled back, and unloading the plugin restores the previous routing.
- Supports DSH `0.3.x` (`engines.dsh: ^0.3.0-rc.1`); verified against the running DSH 0.3.0-rc.1: tool registry, `/api` exact Fetch route, Settings section and icon slots, locale seat, React 19 client, and the shipped HTTP-proxy engine.

## 0.1.0 — 2026-12-06

Initial implementation; not released.

- Proxy setting, two scopes, `proxy_settings` tool, Settings page with status and test, and the atomic JSON store.
