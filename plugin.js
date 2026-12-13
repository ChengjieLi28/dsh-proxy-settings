/**
 * dsh-proxy-settings — Host half.
 *
 * Owns one user-facing network proxy setting and applies it to this DSH process.
 * The setting covers two scopes, because they have different side effects:
 *
 * - `downloads` (the default): publishes the proxy variables that every process DSH
 *   starts inherits, which is what plugin installations and updates run through
 *   (pnpm, git). DSH's own `fetch()` callers stay direct. This changes no variable
 *   name that a child could see twice, so it is safe on Windows.
 * - `all`: additionally installs the shipped `@deepseek-ai/dsh-http-proxy` policy as
 *   the process-wide undici dispatcher, so the plugin market, plugin details, and
 *   DSH's own outbound requests use the proxy too. That library publishes both
 *   letter-cases of each proxy variable, and on Windows a child process then carries
 *   both spellings, which breaks scripts that build a case-insensitive environment
 *   (for example PowerShell's `Start-Process`). The Settings page reports that
 *   trade-off instead of hiding it.
 *
 * The setting itself is a small JSON file in the DSH home directory, not plugin
 * configuration, because a Settings page changes it at runtime and every applied
 * change must refresh the live routing without reloading the plugin.
 *
 * @module dsh-proxy-settings
 */

import { connect as netConnect } from 'node:net'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Stable diagnostic name. */
export const name = 'dsh-proxy-settings'

/** File under the DSH home directory that owns the setting. */
const STORE_FILE = 'network-proxy.json'

/** Only the user may read the store; a proxy URL can carry credentials. */
const STORE_MODE = 0o600

/** The endpoint the Settings page's test asks the registry through. */
const PROBE_URL = 'https://registry.npmjs.org/-/ping'

/** Bound on the whole test request, so an unreachable proxy reports instead of hanging. */
const PROBE_TIMEOUT_MS = 8000

/** Longest accepted proxy URL, in characters. */
const MAX_PROXY_URL_LENGTH = 2048

/** Longest accepted bypass list, in characters. */
const MAX_NO_PROXY_LENGTH = 2048

/** Which traffic the setting covers; the default keeps DSH's own routing untouched. */
const SCOPES = new Set(['downloads', 'all'])

/**
 * The variables written for child processes. Upper case only: Windows folds the
 * name case anyway, and writing both spellings would put duplicate names into every
 * spawned process, which breaks environment handling in some child programs.
 */
const CHILD_PROXY_ENV_NAMES = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY']

/**
 * Lower-case spellings to clear, including the ones a previous application may have
 * left behind. A child that reads the lower case first must never see a stale value.
 */
const CLEARED_PROXY_ENV_NAMES = ['http_proxy', 'https_proxy', 'no_proxy', 'all_proxy', 'ALL_PROXY']

/** A setting DSH cannot apply as asked; `status` is the HTTP status the Settings page sees. */
class ProxySettingsError extends Error {
  /**
   * @param message - human-readable reason.
   * @param status - HTTP status for the Settings page.
   */
  constructor(message, status = 400) {
    super(message)
    this.name = 'ProxySettingsError'
    this.status = status
  }
}

/**
 * Read one error's message.
 * @param error - any thrown value.
 * @returns the message, or its string form.
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Render a proxy URL for text a person or the agent reads, without its credentials.
 *
 * A proxy URL may carry `user:password`, and a tool result is kept in the Session log
 * and sent to the model. The Settings page still shows the full value to the user who
 * typed it; every other surface gets the credential-free form.
 *
 * @param value - the proxy URL as stored.
 * @returns the URL with any user information replaced, or the input when unparseable.
 */
function maskProxyUrl(value) {
  try {
    const url = new URL(value)
    if (url.username === '' && url.password === '') return value
    url.username = '***'
    url.password = ''
    return url.href
  } catch {
    return value
  }
}

/**
 * Sanitize one stored settings record, keeping whatever a later save can repair.
 * @param value - candidate record read from disk, or the client's request body.
 * @returns settings with trimmed strings and a supported scope.
 */
function sanitizeSettings(value) {
  const record = typeof value === 'object' && value !== null ? value : {}
  return {
    enabled: record.enabled === true,
    scope: typeof record.scope === 'string' && SCOPES.has(record.scope) ? record.scope : 'downloads',
    proxyUrl: typeof record.proxyUrl === 'string' ? record.proxyUrl.trim() : '',
    noProxy: typeof record.noProxy === 'string' ? record.noProxy.trim() : '',
  }
}

/**
 * Read the stored setting, preserving an unreadable file instead of overwriting it.
 * @param file - absolute path of the store.
 * @returns the settings, their last write time, and a localized-code warning if any.
 */
async function readStore(file) {
  let text
  try {
    // Windows text editors may prepend a UTF-8 BOM; JSON.parse rejects it.
    text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
  } catch (error) {
    if (error?.code === 'ENOENT') return { settings: sanitizeSettings({}), updatedAt: undefined, warning: null }
    return {
      settings: sanitizeSettings({}),
      updatedAt: undefined,
      warning: { code: 'unreadable', message: messageOf(error) },
    }
  }
  try {
    const parsed = JSON.parse(text)
    const record = typeof parsed === 'object' && parsed !== null ? parsed : {}
    const raw = typeof record.settings === 'object' && record.settings !== null ? record.settings : record
    return {
      settings: sanitizeSettings(raw),
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : undefined,
      warning: null,
    }
  } catch {
    return { settings: sanitizeSettings({}), updatedAt: undefined, warning: { code: 'corrupt' } }
  }
}

/**
 * Accept the URL spellings people actually type in a proxy field.
 *
 * A bare `host:port` is read as an HTTP proxy, matching the way proxy applications
 * print their address; anything else must name its scheme. A SOCKS or PAC URL is
 * refused here rather than silently ignored, because DSH cannot route it and a
 * download that fails for that reason is hard to explain.
 *
 * @param raw - the value as typed.
 * @returns the normalized proxy URL, or '' for "no proxy".
 * @throws {ProxySettingsError} when the value cannot be a proxy URL.
 */
function normalizeProxyUrl(raw) {
  let value = raw.trim()
  if (value === '') return ''
  if (value.length > MAX_PROXY_URL_LENGTH) {
    throw new ProxySettingsError(`the proxy URL must be at most ${String(MAX_PROXY_URL_LENGTH)} characters`)
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    // `127.0.0.1:7897` and `localhost:8080` are the common shapes; a value with a
    // space or a path is not a host:port and is reported instead of guessed at.
    if (!/^[^\s/\\]+$/.test(value)) {
      throw new ProxySettingsError(`"${maskProxyUrl(raw)}" is not a valid proxy URL; use a form such as http://127.0.0.1:7897`)
    }
    value = `http://${value}`
  }
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new ProxySettingsError(`"${maskProxyUrl(raw)}" is not a valid proxy URL; use a form such as http://127.0.0.1:7897`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProxySettingsError(`only http:// and https:// proxy URLs are supported, so ${parsed.protocol}// cannot be used`)
  }
  if (parsed.hostname === '') {
    throw new ProxySettingsError(`"${maskProxyUrl(raw)}" names no proxy host`)
  }
  // The parsed form percent-encodes credentials and whitespace, so what reaches the
  // environment is exactly what the proxy URL means rather than the raw typed text.
  return parsed.href
}

/**
 * Normalize a bypass list into host entries, deduplicated in the user's order.
 * @param raw - the value as typed.
 * @returns the normalized list, or '' for "nothing extra bypassed".
 * @throws {ProxySettingsError} when an entry is not a host or host:port.
 */
function normalizeNoProxy(raw) {
  const value = raw.trim()
  if (value === '') return ''
  if (value.length > MAX_NO_PROXY_LENGTH) {
    throw new ProxySettingsError(`the bypass list must be at most ${String(MAX_NO_PROXY_LENGTH)} characters`)
  }
  const entries = value.split(/[,\s]+/).map(entry => entry.trim()).filter(entry => entry !== '')
  for (const entry of entries) {
    if (entry === '*') continue
    if (!/^(\*\.)?[a-z0-9_.:\[\]-]+$/i.test(entry)) {
      throw new ProxySettingsError(`"${entry}" is not a host or host:port entry for the bypass list`)
    }
  }
  return [...new Set(entries)].join(',')
}

/**
 * Normalize one complete settings candidate.
 * @param input - settings as the Settings page or the agent tool supplied them.
 * @returns settings ready to store and apply.
 * @throws {ProxySettingsError} when an enabled setting has no usable proxy URL.
 */
function normalizeSettings(input) {
  const scope = typeof input.scope === 'string' && SCOPES.has(input.scope) ? input.scope : 'downloads'
  const rawProxyUrl = typeof input.proxyUrl === 'string' ? input.proxyUrl.trim() : ''
  const rawNoProxy = typeof input.noProxy === 'string' ? input.noProxy.trim() : ''
  if (input.enabled !== true) {
    // Turning the proxy off must succeed even when the address box still holds a
    // half-typed URL: normalize what is valid and keep any other text verbatim so the
    // page can still show what the user typed.
    let proxyUrl = rawProxyUrl
    let noProxy = rawNoProxy
    try {
      proxyUrl = normalizeProxyUrl(rawProxyUrl)
    } catch {
      // Kept verbatim; nothing uses it while the proxy is off.
    }
    try {
      noProxy = normalizeNoProxy(rawNoProxy)
    } catch {
      // Kept verbatim; nothing uses it while the proxy is off.
    }
    return { enabled: false, scope, proxyUrl, noProxy }
  }
  const proxyUrl = normalizeProxyUrl(rawProxyUrl)
  const noProxy = normalizeNoProxy(rawNoProxy)
  if (proxyUrl === '') {
    throw new ProxySettingsError('enter a proxy URL such as http://127.0.0.1:7897 before turning the proxy on')
  }
  return { enabled: true, scope, proxyUrl, noProxy }
}

/**
 * Answer one JSON value to the Settings page.
 * @param status - HTTP status.
 * @param value - JSON-serializable body.
 * @returns the Fetch response.
 */
function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/**
 * Check that the configured proxy accepts connections, without needing the shipped
 * dispatcher. Used by the test button in `downloads` scope, where DSH's own request
 * would not pass through the proxy at all.
 * @param proxyUrl - the configured proxy URL.
 * @returns the connection outcome and its duration.
 */
function probeProxySockets(proxyUrl) {
  return new Promise((resolve) => {
    let proxy
    try {
      proxy = new URL(proxyUrl)
    } catch {
      resolve({ ok: false, ms: 0, mode: 'proxy-socket', proxy: proxyUrl, error: `"${proxyUrl}" is not a valid proxy URL` })
      return
    }
    const port = proxy.port !== '' ? Number(proxy.port) : proxy.protocol === 'https:' ? 443 : 80
    const started = Date.now()
    const socket = netConnect({ host: proxy.hostname.replace(/^\[|\]$/g, ''), port })
    let settled = false
    const finish = (outcome) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve({ ...outcome, ms: Date.now() - started, proxy: proxyUrl, mode: 'proxy-socket' })
    }
    socket.setTimeout(PROBE_TIMEOUT_MS)
    socket.once('connect', () => finish({ ok: true }))
    socket.once('timeout', () => finish({ ok: false, error: `the proxy did not accept a connection within ${String(PROBE_TIMEOUT_MS)} ms` }))
    socket.once('error', error => finish({ ok: false, error: messageOf(error) }))
    socket.once('close', () => finish({ ok: false, error: 'the proxy closed the connection' }))
  })
}

/**
 * Loopback entries every published bypass list carries, matching the shipped policy:
 * a child must never send its own localhost traffic to a proxy that cannot reach it,
 * and a proxy running on this machine would reach a service that only listens here.
 */
const LOOPBACK_NO_PROXY = ['localhost', '127.0.0.1', '::1', '[::1]']

/**
 * Merge the loopback entries into a bypass list.
 * @param noProxy - the user's normalized bypass list.
 * @returns the effective list, or `*` unchanged when everything is bypassed.
 */
function mergedNoProxy(noProxy) {
  const entries = noProxy.split(',').map(entry => entry.trim()).filter(entry => entry !== '')
  if (entries.includes('*')) return '*'
  const present = new Set(entries.map(entry => entry.toLowerCase()))
  return [...entries, ...LOOPBACK_NO_PROXY.filter(entry => !present.has(entry))].join(',')
}

/**
 * Register the proxy setting: the live routing, the Settings page's route, and the
 * agent tool that reads and changes the same setting.
 * @param ctx - Host plugin context.
 * @returns when the saved setting is loaded and every contribution is registered.
 */
export async function apply(ctx) {
  const file = join(resolveDshHome(), STORE_FILE)
  const loaded = await readStore(file)
  // A store that was hand-edited or written by an older version must never publish an
  // address DSH cannot use: keep the text so the page can show and fix it, but apply
  // nothing until a save makes it valid again.
  let initialWarning = loaded.warning
  let initialSettings = loaded.settings
  try {
    initialSettings = normalizeSettings(initialSettings)
  } catch (error) {
    initialWarning = { code: 'invalid-settings', message: messageOf(error) }
    initialSettings = { ...initialSettings, enabled: false }
  }
  const state = {
    settings: initialSettings,
    updatedAt: loaded.updatedAt,
    warning: initialWarning,
    /** What the last application attempt achieved, as the Settings page reports it. */
    status: {
      engine: 'off',
      proxy: undefined,
      downloads: 'direct',
      hostRequests: 'direct',
      messages: [],
      caveats: [],
      appliedAt: undefined,
    },
  }

  /** The disposer of the active process-wide policy, when the shipped library installed one. */
  let policyDisposer
  /** Restores the variables written when no process-wide policy is installed. */
  let restoreFallback
  /** The shipped proxy library, once it loads; `undefined` while it cannot. */
  let libraryModule
  /** Why the shipped library could not be loaded, for the status the user reads. */
  let libraryFailure
  /** Set once the plugin is unloading, so a queued mutation stops instead of applying. */
  let unloaded = false

  /** Mutations run one at a time so an in-memory snapshot cannot race a write or an apply. */
  let mutationTail = Promise.resolve()

  /**
   * Run one mutation after every previously accepted mutation settled.
   * @param operation - state change, its atomic write, and the routing apply.
   * @returns the operation's result.
   */
  function runMutation(operation) {
    const run = mutationTail.then(operation)
    mutationTail = run.catch(() => {})
    return run
  }

  /**
   * Load the shipped proxy library once, remembering why it is unavailable.
   * @returns the module, or `undefined` when this installation cannot provide it.
   */
  async function loadLibrary() {
    if (libraryModule !== undefined) return libraryModule
    try {
      libraryModule = await import('@deepseek-ai/dsh-http-proxy')
      libraryFailure = undefined
      return libraryModule
    } catch (error) {
      libraryFailure = messageOf(error)
      return undefined
    }
  }

  /**
   * The environment the shipped library resolves its policy from: exactly what the
   * user configured in the page, never this process's ambient proxy variables.
   * @param settings - the setting to express as an environment.
   * @returns an `EnvLookup` naming `http_proxy`, `https_proxy`, and `no_proxy`.
   */
  function envLookupOf(settings) {
    const proxy = settings.proxyUrl
    // The launch environment's own bypass entries keep working under this policy, so a
    // host the user excluded there is not sent to a proxy by the process-wide engine.
    const ambient = (process.env.NO_PROXY ?? process.env.no_proxy ?? '').trim()
    const noProxy = [settings.noProxy, ambient].filter(entry => entry !== '').join(',')
    return {
      get(variableName) {
        const lower = String(variableName).toLowerCase()
        if ((lower === 'http_proxy' || lower === 'https_proxy') && proxy !== '') return { value: proxy }
        if (lower === 'no_proxy' && noProxy !== '') return { value: noProxy }
        return undefined
      },
    }
  }

  /**
   * Write the proxy variables into this process for children that inherit the
   * environment, and remember how to put every name back.
   *
   * Windows folds an environment name's case, so clearing a lower-case spelling also
   * clears the upper-case variable. Every name is therefore cleared before any value
   * is written, and only the upper-case spelling is published: a child that reads the
   * lower case first must never see a stale value, and a child that builds a
   * case-insensitive view must never see the same variable twice.
   *
   * @param settings - the setting to publish.
   */
  function writeFallbackEnvironment(settings) {
    const names = [...CHILD_PROXY_ENV_NAMES, ...CLEARED_PROXY_ENV_NAMES]
    const previous = {}
    for (const envName of names) previous[envName] = process.env[envName]
    // The user's own bypass entries stay effective while this plugin publishes its own:
    // replacing them with the setting's list would send traffic the environment excludes
    // straight to the proxy.
    const ambientNoProxy = (previous.NO_PROXY ?? previous.no_proxy ?? '').trim()
    for (const envName of names) Reflect.deleteProperty(process.env, envName)
    const values = {
      HTTP_PROXY: settings.proxyUrl,
      HTTPS_PROXY: settings.proxyUrl,
      NO_PROXY: mergedNoProxy([settings.noProxy, ambientNoProxy].filter(entry => entry !== '').join(',')),
      NODE_USE_ENV_PROXY: '1',
    }
    for (const envName of CHILD_PROXY_ENV_NAMES) {
      const value = values[envName]
      if (value === undefined) Reflect.deleteProperty(process.env, envName)
      else process.env[envName] = value
    }
    restoreFallback = () => {
      restoreFallback = undefined
      for (const envName of names) Reflect.deleteProperty(process.env, envName)
      for (const [envName, value] of Object.entries(previous)) {
        if (value !== undefined) process.env[envName] = value
      }
    }
  }

  /**
   * Remove whatever the last application installed: the process-wide policy when the
   * shipped library owns it, otherwise the variables this plugin wrote.
   * @returns when the previous routing is back.
   */
  async function stopPolicy() {
    const dispose = policyDisposer
    policyDisposer = undefined
    if (dispose !== undefined) {
      try {
        await dispose()
      } catch {
        // A dispatcher that could not close has already stopped routing; the next
        // apply installs a fresh policy, so there is nothing left to report.
      }
    }
    restoreFallback?.()
  }

  /**
   * Apply the current setting to this process and record what the Settings page shows.
   * Never throws: a rejected URL, a missing library, or an unexpected transport failure
   * is reported in `state.status`.
   * @returns when the new routing is installed.
   */
  async function applyPolicy() {
    try {
      await stopPolicy()
      state.status = await appliedStatus()
    } catch (error) {
      // A half-applied state is worse than none: stop whatever this attempt installed
      // so the process is back on its previous routing, and report the failure.
      await stopPolicy().catch(() => {})
      state.status = {
        engine: 'off',
        proxy: undefined,
        downloads: 'direct',
        hostRequests: 'direct',
        messages: [`the proxy setting could not be applied: ${messageOf(error)}`],
        caveats: [],
        appliedAt: new Date().toISOString(),
      }
    }
  }

  /**
   * Install the routing the current setting asks for and describe the result.
   * @returns the status the Settings page reads.
   */
  async function appliedStatus() {
    const settings = state.settings
    const status = {
      engine: 'off',
      proxy: undefined,
      hostProxy: undefined,
      downloads: 'direct',
      hostRequests: 'direct',
      messages: [],
      caveats: [],
      appliedAt: new Date().toISOString(),
    }
    if (settings.enabled && settings.proxyUrl !== '') {
      const library = await loadLibrary()
      /**
       * How DSH's own `fetch()` callers would send the registry request now: the policy
       * installed for this process, whether this plugin or the launcher installed it.
       * @returns the route, or `undefined` when no policy is installed.
       */
      const hostRoute = () => {
        if (library === undefined) return undefined
        try {
          return library.proxyRouteFor(new URL(PROBE_URL))
        } catch {
          return undefined
        }
      }
      if (settings.scope === 'downloads') {
        // Children inherit these variables: pnpm and git installs use the proxy while
        // DSH's own request routing stays exactly as it was. Report what that routing
        // actually is, which a policy installed by the launcher may make proxied too.
        writeFallbackEnvironment(settings)
        status.engine = 'environment'
        const route = hostRoute()
        if (route !== undefined && route.proxied) {
          status.hostRequests = 'proxied'
          status.hostProxy = route.proxy
          // The route comes from the launch environment, not from this setting; the page
          // must not claim the two are the same.
          if (route.proxy !== settings.proxyUrl) status.caveats.push('ambient-host-proxy')
        }
      } else if (library === undefined) {
        // Children can still be routed by the variables they inherit; DSH's own
        // fetch callers need the dispatcher this installation does not provide.
        writeFallbackEnvironment(settings)
        status.engine = 'environment'
        status.messages.push(
          `the built-in proxy engine could not be loaded (${libraryFailure ?? 'unknown error'}); `
            + 'plugin downloads use the proxy through the process environment, but DSH\'s own requests stay direct',
        )
      } else {
        const messages = []
        try {
          policyDisposer = await library.installProxyFromEnvironment(envLookupOf(settings), message => messages.push(message))
        } catch (error) {
          policyDisposer = undefined
          messages.push(`the proxy setting could not be installed: ${messageOf(error)}`)
          // The shipped install may have published the environment before it failed,
          // without handing back a disposer. Clear those names so the fallback below
          // captures a clean baseline and a later disable restores nothing stale.
          for (const envName of [...CHILD_PROXY_ENV_NAMES, ...CLEARED_PROXY_ENV_NAMES]) {
            Reflect.deleteProperty(process.env, envName)
          }
        }
        status.messages.push(...messages)
        if (policyDisposer === undefined) {
          // The engine exists but refused to install: children can still be routed, so
          // a download is proxied even though DSH's own requests are not.
          writeFallbackEnvironment(settings)
          status.engine = 'environment'
        } else {
          // Whether the engine was installed is the engine's own fact; routing one URL
          // through it is a different question, because the bypass list, or the value
          // the engine already refused, can leave that URL direct. Report both.
          const route = hostRoute()
          const installed = messages.length === 0
          status.engine = installed ? 'builtin' : 'rejected'
          if (route !== undefined && route.proxied) {
            status.hostRequests = 'proxied'
            status.hostProxy = route.proxy
          }
          // The library publishes both letter-cases of each proxy variable and its child
          // environment carries both, which Windows rejects where a program builds a
          // case-insensitive environment of its own. That publication accompanies an
          // accepted policy, not a value the engine refused.
          if (installed && process.platform === 'win32') status.caveats.push('windows-duplicate-env')
        }
      }
    }
    if (status.engine === 'builtin' || status.engine === 'environment') {
      const published = process.env.HTTPS_PROXY ?? process.env.https_proxy
      if (published !== undefined && published !== '') {
        status.downloads = 'proxied'
        status.proxy ??= published
      }
    }
    return status
  }

  /**
   * Atomically persist the current setting and its write time.
   * @returns when the complete file replaced the previous one.
   */
  async function persist() {
    const body = `${JSON.stringify({ version: 1, settings: state.settings, updatedAt: state.updatedAt }, null, 2)}\n`
    await writeFileAtomic(file, body, { mode: STORE_MODE })
    state.warning = null
  }

  /**
   * Store and apply a setting.
   * @param input - complete or partial settings; omitted fields keep their saved value.
   * @returns the applied settings.
   */
  function saveSettings(input) {
    return runMutation(async () => {
      if (unloaded) throw new ProxySettingsError('the plugin is being unloaded; reload it and retry', 503)
      const candidate = normalizeSettings({
        enabled: input.enabled ?? state.settings.enabled,
        scope: input.scope ?? state.settings.scope,
        proxyUrl: input.proxyUrl ?? state.settings.proxyUrl,
        noProxy: input.noProxy ?? state.settings.noProxy,
      })
      const previous = state.settings
      const previousUpdatedAt = state.updatedAt
      state.settings = candidate
      state.updatedAt = new Date().toISOString()
      try {
        await persist()
      } catch (error) {
        state.settings = previous
        state.updatedAt = previousUpdatedAt
        throw error
      }
      await applyPolicy()
      return candidate
    })
  }

  /**
   * Ask the npm registry through the active policy, so the page can show a real result.
   * In `downloads` scope there is no policy for DSH's own request, so the test checks
   * that the configured proxy accepts connections instead.
   * @returns the request outcome, including whether the policy routed it.
   */
  async function probe() {
    const enabled = state.settings.enabled
    if (state.settings.proxyUrl === '') {
      return { url: PROBE_URL, ok: false, ms: 0, mode: 'proxy-socket', error: 'no proxy URL is set', enabled }
    }
    const library = await loadLibrary()
    const url = new URL(PROBE_URL)
    let route
    if (library !== undefined) {
      try {
        route = library.proxyRouteFor(url)
      } catch {
        route = undefined
      }
    }
    if (route === undefined || !route.proxied) {
      return { ...(await probeProxySockets(state.settings.proxyUrl)), enabled: state.settings.enabled }
    }
    const started = Date.now()
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      })
      await response.arrayBuffer()
      return {
        url: PROBE_URL,
        ok: response.ok,
        status: response.status,
        ms: Date.now() - started,
        proxied: true,
        proxy: route.proxy,
        mode: 'dispatcher',
        enabled: state.settings.enabled,
      }
    } catch (error) {
      return {
        url: PROBE_URL,
        ok: false,
        ms: Date.now() - started,
        proxied: true,
        error: messageOf(error),
        mode: 'dispatcher',
        enabled: state.settings.enabled,
      }
    }
  }

  /** Snapshot the setting and its live status for the Settings page. */
  function snapshot() {
    return {
      settings: { ...state.settings },
      status: { ...state.status, messages: [...state.status.messages], caveats: [...state.status.caveats] },
      store: { file, updatedAt: state.updatedAt, warning: state.warning },
    }
  }

  /**
   * Render the setting and its live status for the agent tool.
   * @returns a one-shot description.
   */
  function describeState() {
    const status = state.status
    const lines = [
      state.settings.enabled
        ? `Network proxy: ${maskProxyUrl(state.settings.proxyUrl)} (scope: ${state.settings.scope})`
        : 'Network proxy: off (DSH and its downloads connect directly)',
    ]
    if (state.settings.noProxy !== '') lines.push(`Bypass list: ${state.settings.noProxy}`)
    const warning = state.warning
    if (warning !== null && warning !== undefined) {
      const detail = typeof warning.message === 'string' ? `: ${warning.message}` : ''
      lines.push(`Warning: the saved setting could not be loaded (${warning.code}${detail})`)
    }
    if (state.settings.enabled) {
      const proxy = maskProxyUrl(status.proxy ?? state.settings.proxyUrl)
      const hostProxy = maskProxyUrl(status.hostProxy ?? '')
      lines.push(`Plugin downloads: ${status.downloads === 'proxied' ? `proxied via ${proxy}` : 'direct'}`)
      lines.push(`DSH's own requests: ${status.hostRequests === 'proxied' ? `proxied via ${hostProxy}` : 'direct'}`)
      lines.push(`Applied by: ${status.engine}`)
      for (const message of status.messages) lines.push(`Diagnostic: ${message}`)
      if (status.caveats.includes('windows-duplicate-env')) {
        lines.push('Note: on Windows, child processes carry both letter-cases of the proxy variables; scripts that build a case-insensitive environment (such as PowerShell Start-Process) can reject that. Use scope "downloads" to avoid it.')
      }
      if (status.caveats.includes('ambient-host-proxy')) {
        lines.push(`Note: DSH's own requests use the proxy from the launch environment (${hostProxy}), not this setting; choose scope "all" to route them through this setting instead.`)
      }
    }
    return lines.join('\n')
  }

  /**
   * Serve the Settings page's read, save, and test requests.
   * @param request - authenticated same-origin GET or POST.
   * @returns the JSON response.
   */
  async function handleHttp(request) {
    try {
      if (request.method === 'GET') {
        // A read waits for any accepted mutation, including its routing apply.
        await mutationTail.catch(() => {})
        return jsonResponse(200, snapshot())
      }
      const body = await request.json().catch(() => undefined)
      if (typeof body !== 'object' || body === null) throw new ProxySettingsError('request body must be a JSON object')
      if (body.action === 'save') {
        await saveSettings(body)
        return jsonResponse(200, snapshot())
      }
      if (body.action === 'test') {
        // The probe reads the live routing, so it runs inside the mutation queue: a save
        // cannot swap the environment or the dispatcher halfway through the test.
        const test = await runMutation(() => probe())
        return jsonResponse(200, { ...snapshot(), test })
      }
      throw new ProxySettingsError(`unknown action ${JSON.stringify(body.action)}`)
    } catch (error) {
      const status = error instanceof ProxySettingsError ? error.status : 500
      return jsonResponse(status, { error: messageOf(error) })
    }
  }

  // The saved setting applies before any contribution is visible: a plugin install
  // requested right after boot must already use the proxy.
  await applyPolicy()

  // Unloading the plugin restores the routing that was in effect before it applied.
  // `unloaded` also keeps a queued save from re-installing routing nobody owns.
  ctx.effect(() => () => {
    unloaded = true
    return stopPolicy()
  }, 'dsh-proxy-settings:policy')

  // The Settings page is a browser client; production profiles expose the shared
  // `/api` channel only when the Web carrier is composed.
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.connection.fetch.register({
      path: '/api/proxy-settings',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: handleHttp,
    })
  })

  // The agent can use the same setting the page edits: a user who asks to route
  // downloads through a proxy does not have to open Settings.
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'proxy_settings',
      description: 'Read or change the network proxy DSH uses for downloads and, optionally, its own requests. '
        + 'Plugin installations and updates (pnpm, git) always follow this proxy; local addresses always connect '
        + 'directly. Use action "get" to see the current proxy and whether it is applied, "set" to enable it for a '
        + 'proxy URL, "off" to disable it, and "test" to check that the registry is reachable through it. Changes '
        + 'apply immediately and also reach the installers DSH starts.',
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: ['get', 'set', 'off', 'test'],
          description: 'get: report the current proxy and its live status; set: enable the proxy for a URL; '
            + 'off: disable the proxy; test: check that the registry is reachable through the proxy.',
        },
        proxyUrl: {
          type: 'string',
          description: 'Proxy URL for action "set", such as http://127.0.0.1:7897. A bare host:port is read as an HTTP proxy.',
        },
        scope: {
          type: 'string',
          enum: ['downloads', 'all'],
          description: 'For action "set": "downloads" (default) routes plugin installs through the proxy while '
            + 'DSH\'s own requests stay direct; "all" also routes the plugin market and DSH\'s own requests, which on '
            + 'Windows makes child processes carry both letter-cases of the proxy variables, a form some scripts reject.',
        },
        noProxy: {
          type: 'string',
          description: 'Optional bypass list for action "set": comma-separated hosts reached directly. '
            + 'localhost and 127.0.0.1 are always bypassed.',
        },
        enabled: {
          type: 'boolean',
          description: 'For action "set": false saves the URL without enabling it.',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            message: { type: 'string', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: value.message }],
      },
      presentCall: args => ({
        card: 'generic',
        title: `Proxy · ${args.action}`,
        kind: 'other',
        // The card is UI text like any other: never repeat a URL that carries credentials.
        rawInput: typeof args.proxyUrl === 'string' ? { ...args, proxyUrl: maskProxyUrl(args.proxyUrl) } : args,
      }),
      async execute(args, exec) {
        if (args.action === 'get') return { ok: true, message: describeState() }
        if (args.action === 'test') {
          const test = await runMutation(() => probe())
          const testedProxy = maskProxyUrl(test.proxy ?? state.settings.proxyUrl)
          if (test.ok && test.mode === 'dispatcher') {
            return { ok: true, message: `Reached ${test.url} through ${testedProxy} in ${String(test.ms)} ms (HTTP ${String(test.status)}).` }
          }
          if (test.ok) {
            return {
              ok: true,
              message: test.enabled === true
                ? `The proxy ${testedProxy} accepted a connection in ${String(test.ms)} ms; plugin downloads use it.`
                : `The proxy ${testedProxy} accepted a connection in ${String(test.ms)} ms, but the proxy is off; turn it on to use it.`,
            }
          }
          return {
            ok: false,
            message: `The proxy test failed after ${String(test.ms)} ms: ${test.error ?? `HTTP ${String(test.status)}`}`,
          }
        }
        // Changing the process-wide network route is an owner decision: a delegated
        // subagent working on untrusted content must not redirect every later download
        // and request, or turn the proxy off to bypass it.
        const caller = exec?.agent
        if (caller !== undefined && caller.session.header.origin === 'subagent') {
          throw new ProxySettingsError('a delegated subagent cannot change the network proxy; report the change to the calling agent instead')
        }
        if (args.action === 'off') {
          await saveSettings({ enabled: false })
          return { ok: true, message: `Proxy is off.\n${describeState()}` }
        }
        if (typeof args.proxyUrl !== 'string' || args.proxyUrl.trim() === '') {
          throw new ProxySettingsError('action "set" requires a proxyUrl, such as http://127.0.0.1:7897')
        }
        const saved = await saveSettings({
          enabled: args.enabled !== false,
          scope: args.scope ?? state.settings.scope,
          proxyUrl: args.proxyUrl,
          noProxy: args.noProxy ?? state.settings.noProxy,
        })
        return {
          ok: true,
          message: saved.enabled
            ? `Proxy saved and applied.\n${describeState()}`
            : `Proxy URL saved but not enabled.\n${describeState()}`,
        }
      },
    })), 'dsh-proxy-settings:tool')
  })
}
