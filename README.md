# dsh-proxy-settings

One HTTP proxy setting for DeepSeek Harness downloads.

English | [中文](README.zh.md)

Requires DeepSeek Harness 0.3.x (`engines.dsh` is `^0.3.0-rc.1`); verified on DSH 0.3.0-rc.1.

## Features

- **Settings → Network proxy** page: turn the proxy on, enter an address such as
  `http://127.0.0.1:7897`, pick a scope, save — it applies immediately, with no restart.
- **Plugin downloads follow it**: installing and updating plugins runs pnpm and git as child
  processes, and they inherit the proxy environment this plugin publishes.
- **Two scopes**: `Plugin downloads only` (default) routes installs while DSH's own requests stay
  direct; `All DSH requests` also routes the plugin market, model calls, and web requests through the
  shipped `@deepseek-ai/dsh-http-proxy` policy engine.
- **Honest status**: the page shows what is actually applied — plugin downloads, DSH requests, which
  engine, and the diagnostics the proxy engine reports.
- **Test connection**: checks the proxy (port reachable, or a real registry request through the
  dispatcher) and reports the result and timing.
- **Agent tool** `proxy_settings` (`get` / `set` / `off` / `test`) so the agent can read and change
  the same setting; a delegated subagent cannot change it.
- **Safe by default on Windows**: in the default scope every child process sees one spelling of each
  proxy variable, so scripts that build a case-insensitive environment (for example PowerShell
  `Start-Process`) keep working.

## Install

**Through Discover (recommended)**: in DSH open **Plugins → Discover → Add index source** and add

```
https://cdn.jsdelivr.net/gh/ChengjieLi28/dsh-proxy-settings@main/index.json
```

then install the listed version.

**From a release tarball**: download `dsh-proxy-settings-<version>.tgz` from the
[Releases](https://github.com/ChengjieLi28/dsh-proxy-settings/releases) page, verify it against
`SHA256SUMS.txt`, and install the file:

```sh
dsh plugin --profile <profile> add ./dsh-proxy-settings-<version>.tgz
```

**From the Git repository**:

```sh
dsh plugin --profile <profile> add github:ChengjieLi28/dsh-proxy-settings
```

## Use it

1. Open **Settings** from the sidebar.
2. Choose **Network proxy**.
3. Turn on **Use a proxy**, enter the address — for example `http://127.0.0.1:7897` — choose a scope,
   and choose **Save**.

The change applies immediately; no restart is needed. The page also shows where the setting is
stored, and **Test connection** reports whether the proxy currently answers.

## Scopes

| Scope | Plugin installs and updates | Plugin market, model calls, web requests | Notes |
|---|---|---|---|
| **Plugin downloads only** (default) | proxy | direct | Safest on Windows: child processes keep one spelling per variable |
| **All DSH requests** | proxy | proxy | On Windows a child process then carries both letter-cases of each proxy variable, and scripts that build a case-insensitive environment (for example PowerShell `Start-Process`) can reject that |

Local addresses — `localhost`, `127.0.0.1`, `::1`, and the rest of the loopback range — always connect
directly in both scopes. A user-supplied bypass list is merged with the launch environment's own
`NO_PROXY` entries.

## Agent tool

`proxy_settings` exposes the same setting to the agent:

| Action | Effect |
|---|---|
| `get` | report the saved proxy, its scope, and what is applied right now |
| `set` | enable the proxy for a URL (optionally with `scope` and `noProxy`) |
| `off` | disable the proxy |
| `test` | probe the proxy or the registry through it |

The tool masks credentials in its output. Changing the setting is an owner decision: a delegated
subagent cannot change or disable it.

## How it works

Plugin installs and updates run through pnpm and git, which DSH starts as child processes with a
scrubbed environment that DSH derives from the Host process. In **Plugin downloads only** scope this
plugin publishes `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` (single spelling, loopback bypass merged) and
`NODE_USE_ENV_PROXY` there, so those installers use the proxy while DSH's own request routing is
untouched.

In **All DSH requests** scope it additionally installs the shipped `@deepseek-ai/dsh-http-proxy`
policy as the process-wide dispatcher, so `fetch()` callers — the plugin market, plugin details, model
requests, web requests — use it too. Unloading the plugin or turning the proxy off restores the
routing that was in effect before.

## Limitations

- Only `http://` and `https://` proxy URLs are supported. A SOCKS or PAC URL is reported in the status
  card instead of being silently ignored, because DSH cannot route it.
- A bare `host:port` value is read as an `http://` proxy; a saved URL is normalized through the URL
  parser (a trailing `/` is normal).
- A proxy URL that needs credentials carries them in the URL. The URL is stored as plain text in
  `network-proxy.json` (mode `600` on POSIX; on Windows it inherits the ACL of your user profile
  directory), shown in full on the Settings page, and visible to the agent through the
  `proxy_settings` tool, whose output masks the credentials. Anything DSH starts can read the
  environment, so prefer a proxy entry point that needs no password when that matters.
- A TLS-intercepting proxy needs its certificate before the process starts (`NODE_EXTRA_CA_CERTS`);
  this plugin does not set it.
- In **Plugin downloads only** scope, DSH's own requests stay direct, so the plugin market may be slow
  or unreachable where direct egress is blocked. Choose **All DSH requests** for that case.
- Children spawned before the setting was applied keep the routing they started with.
- If `network-proxy.json` becomes unreadable or holds an invalid URL, the proxy stays off and the
  status card says why; saving a valid setting clears the warning.
- Requests that DSH sends over its own HTTP client rather than `fetch` (usage telemetry) stay direct;
  nothing in DSH depends on them.

## Storage

`network-proxy.json` in the DSH home directory (`~/.dsh` by default). Delete the file to return to a
fresh, disabled setting.

## Development

```sh
node --check plugin.js
node --check client.js
npm run check          # structural validation: manifest, patch, locales, icon, index
npm run market:index   # rewrite index.json for the current commit (release workflow does this)
```

The release workflow (`.github/workflows/release.yml`) runs on a `v*` tag: it verifies the tag matches
`package.json`, validates the repository, packs the installable tarball with `SHA256SUMS.txt`, creates
the GitHub Release, then refreshes `index.json` from the released tree and purges the jsDelivr cache.

## License

MIT
