/**
 * dsh-proxy-settings — browser half.
 *
 * Adds one Settings page ("Network proxy") that reads and writes the proxy the
 * Host applies to DSH downloads: plugin installs and updates (pnpm), the plugin
 * market, and DSH's own outbound requests. The page talks to the Host half over
 * the owner-only exact Fetch route `/api/proxy-settings` on the shared `/api`
 * channel, so it needs no Remote namespace or build step. A matching navigation
 * icon is registered into `settings.section.icon`.
 */
window.__ModuleLoader__.load({
  id: 'dsh-proxy-settings',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    /** Locale namespace owned by this plugin. */
    const NS = 'dshProxy'

    /** Host route owned by the same package's Host half. */
    const API_PATH = '/api/proxy-settings'

    /** English copy; one of the two baseline locales the locale service requires. */
    const en = {
      nav: 'Network proxy',
      title: 'Network proxy',
      hint: 'Send DSH\'s downloads through an HTTP proxy. Installing and updating plugins (pnpm, git) uses it; choose how much else goes through it below. Local addresses always connect directly.',
      useProxy: 'Use a proxy',
      useProxyHint: 'Applies immediately: the next plugin install uses it, and the scope decides what else does.',
      badgeOn: 'On',
      badgeOff: 'Off',
      scopeLabel: 'Proxy scope',
      scopeDownloads: 'Plugin downloads only',
      scopeDownloadsHint: 'Installs and updates of plugins use the proxy. DSH\'s own requests stay direct. Safe on Windows.',
      scopeAll: 'All DSH requests',
      scopeAllHint: 'The plugin market, model calls, and web requests use the proxy too. On Windows, child processes then carry both letter-cases of the proxy variables, which some scripts reject.',
      caveatWindows: 'Windows note: with this scope, programs DSH starts receive both spellings of each proxy variable. Scripts that build a case-insensitive environment, such as PowerShell Start-Process, can fail. Switch to “Plugin downloads only” to avoid it.',
      proxyLabel: 'Proxy URL',
      proxyPlaceholder: 'http://127.0.0.1:7897',
      proxyHint: 'http:// and https:// proxies only. Put credentials in the URL when your proxy needs them (http://user:password@127.0.0.1:7897); the URL is stored as plain text in your DSH home directory, and the agent sees it masked in its proxy_settings tool.',
      advanced: 'Advanced',
      bypassLabel: 'Bypass list',
      bypassPlaceholder: 'internal.example.com, *.corp.example.com',
      bypassHint: 'Hosts reached directly, separated by commas. localhost, 127.0.0.1, and ::1 are always bypassed.',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved. Downloads use this proxy now.',
      savedOff: 'Saved. The proxy is off; DSH and its downloads connect directly.',
      revert: 'Revert',
      test: 'Test connection',
      testing: 'Testing…',
      testProxied: 'Test passed: the npm registry answered through {proxy} in {ms} ms.',
      testProxyReachable: 'Test passed: the proxy accepted a connection in {ms} ms. Plugin downloads use it.',
      testProxyReachableOff: 'The saved proxy accepted a connection in {ms} ms, but the proxy is off; turn it on to use it.',
      testDirect: 'The npm registry answered, but the request did not go through the proxy.',
      testFailed: 'The test failed after {ms} ms: {error}',
      testRequestFailed: 'Could not run the test: {error}',
      testUnverified: 'The built-in proxy engine is not active, so the test only checked direct connectivity.',
      loading: 'Loading the proxy setting…',
      loadFailed: 'Could not load the proxy setting.',
      saveFailed: 'Could not save the proxy setting.',
      retry: 'Retry',
      statusTitle: 'Status',
      engineLabel: 'Applied by',
      engineBuiltin: 'DSH proxy policy — active now',
      engineEnvironment: 'Process environment — downloads only',
      engineRejected: 'Not applied — check the proxy URL',
      engineOff: 'Off — DSH connects directly',
      downloadsLabel: 'Plugin downloads',
      hostLabel: 'DSH requests',
      viaProxy: 'Through {proxy}',
      direct: 'Direct',
      diagnostics: 'Diagnostics',
      storeLabel: 'Stored in',
      emptyUrlRequired: 'Enter a proxy URL such as http://127.0.0.1:7897 before turning the proxy on.',
      disabledNote: 'The proxy is off. DSH and its downloads connect directly.',
      fallbackNote: 'Plugin downloads already use the proxy through the process environment, but DSH\'s own requests need the built-in proxy engine that this installation could not load.',
      warningCorrupt: 'The saved proxy setting could not be read; the previous file was kept. The proxy is off until you save a valid setting.',
      warningUnreadable: 'The saved proxy setting could not be read ({error}). The proxy is off until you save a valid setting.',
      warningInvalidSettings: 'The saved proxy setting is not valid ({error}). The proxy is off until you fix and save it.',
      caveatAmbientHostProxy: 'DSH\'s own requests still use the proxy from the launch environment ({proxy}), not this setting. Choose “All DSH requests” to route them through this setting instead.',
      hostBypassedNote: 'The proxy policy is active, but the registry test destination matches your bypass list, so that request connects directly. Other requests still use the proxy.',
    }

    /** Chinese copy. */
    const zh = {
      nav: '网络代理',
      title: '网络代理',
      hint: '让 DSH 的下载走 HTTP 代理。安装和更新插件（pnpm、git）会使用它，其余流量由下方“代理范围”决定；本机地址始终直连。',
      useProxy: '使用代理',
      useProxyHint: '立即生效：下一次安装插件就会使用它，其余流量由“代理范围”决定。',
      badgeOn: '已启用',
      badgeOff: '未启用',
      scopeLabel: '代理范围',
      scopeDownloads: '仅插件下载',
      scopeDownloadsHint: '安装和更新插件走代理，DSH 自身的请求保持直连。在 Windows 上最兼容。',
      scopeAll: 'DSH 全部请求',
      scopeAllHint: '插件市场、模型请求和网页请求也走代理。Windows 下子进程会同时收到代理变量的两种大小写，个别脚本可能因此报错。',
      caveatWindows: 'Windows 提示：该范围下 DSH 启动的程序会同时收到每个代理变量的两种大小写。像 PowerShell Start-Process 这类会构造大小写不敏感环境字典的脚本可能失败。改用“仅插件下载”即可避免。',
      proxyLabel: '代理地址',
      proxyPlaceholder: 'http://127.0.0.1:7897',
      proxyHint: '仅支持 http:// 和 https:// 代理。代理需要认证时把账号密码写进地址（http://user:password@127.0.0.1:7897）；地址以明文保存在 DSH 主目录的设置文件里，智能体的 proxy_settings 工具只会看到脱敏后的地址。',
      advanced: '高级',
      bypassLabel: '直连列表',
      bypassPlaceholder: 'internal.example.com, *.corp.example.com',
      bypassHint: '用逗号分隔的直连主机。localhost、127.0.0.1 和 ::1 始终直连。',
      save: '保存',
      saving: '保存中…',
      saved: '已保存，下载现在使用该代理。',
      savedOff: '已保存，代理已关闭，DSH 与下载都直连。',
      revert: '还原',
      test: '测试连接',
      testing: '测试中…',
      testProxied: '测试通过：{ms} 毫秒内经 {proxy} 访问到 npm registry。',
      testProxyReachable: '测试通过：{ms} 毫秒内成功连接到代理，插件下载会使用它。',
      testProxyReachableOff: '已保存的代理在 {ms} 毫秒内可连接，但代理当前是关闭的；开启后才会使用。',
      testDirect: 'npm registry 有响应，但这次请求没有经过代理。',
      testFailed: '测试失败（{ms} 毫秒）：{error}',
      testRequestFailed: '无法执行测试：{error}',
      testUnverified: '内置代理策略未生效，本次测试只验证了直连。',
      loading: '正在读取代理设置…',
      loadFailed: '无法读取代理设置。',
      saveFailed: '无法保存代理设置。',
      retry: '重试',
      statusTitle: '状态',
      engineLabel: '生效方式',
      engineBuiltin: 'DSH 代理策略 — 当前已生效',
      engineEnvironment: '进程环境变量 — 仅下载生效',
      engineRejected: '未生效 — 请检查代理地址',
      engineOff: '关闭 — DSH 直连',
      downloadsLabel: '插件下载',
      hostLabel: 'DSH 请求',
      viaProxy: '经 {proxy}',
      direct: '直连',
      diagnostics: '诊断信息',
      storeLabel: '保存位置',
      emptyUrlRequired: '请先填写代理地址，例如 http://127.0.0.1:7897，再启用代理。',
      disabledNote: '代理已关闭，DSH 与它的下载都直连。',
      fallbackNote: '插件下载已经通过进程环境变量走代理，但 DSH 自身的请求需要内置代理引擎，而当前安装未能加载它。',
      warningCorrupt: '无法读取已保存的代理设置，原文件已保留。在保存有效设置前，代理处于关闭状态。',
      warningUnreadable: '无法读取已保存的代理设置（{error}）。在保存有效设置前，代理处于关闭状态。',
      warningInvalidSettings: '已保存的代理设置无效（{error}）。修正并保存后才会生效。',
      caveatAmbientHostProxy: 'DSH 自身的请求仍在使用启动环境里的代理（{proxy}），不受这里的设置影响。选择“DSH 全部请求”可改由这里控制。',
      hostBypassedNote: '代理策略已生效，但测试用的 registry 地址被直连列表命中，因此这条请求走直连；其他请求仍走代理。',
    }

    /** Page styles; every color is a host theme token so light and dark both follow the app. */
    const STYLES = `
.dsh-proxy-page{display:flex;flex-direction:column;gap:14px;padding:2px 0 24px;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.55}
.dsh-proxy-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dsh-proxy-title{margin:0 0 4px;font-size:18px;font-weight:600;line-height:1.4}
.dsh-proxy-hint{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary);max-width:560px}
.dsh-proxy-badge{font-size:12px;padding:2px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-proxy-badge[data-on="true"]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.dsh-proxy-card{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.dsh-proxy-form{display:flex;flex-direction:column;gap:12px;padding:14px}
.dsh-proxy-switchrow{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}
.dsh-proxy-row-title{font-size:14px;font-weight:600}
.dsh-proxy-row-hint{margin:2px 0 0;font-size:12.5px;color:var(--dsw-alias-label-secondary);max-width:460px}
.dsh-proxy-switch{position:relative;width:34px;height:20px;padding:0;border:none;border-radius:999px;background:var(--dsw-alias-border-l2);cursor:pointer;flex-shrink:0;transition:background-color .15s ease}
.dsh-proxy-switch[data-on="true"]{background:var(--dsw-alias-brand-primary)}
.dsh-proxy-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-proxy-switch:disabled{opacity:.5;cursor:default}
.dsh-proxy-switch-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);transition:transform .15s ease}
.dsh-proxy-switch[data-on="true"] .dsh-proxy-switch-knob{transform:translateX(14px)}
.dsh-proxy-field{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dsh-proxy-input{box-sizing:border-box;width:100%;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:7px 10px}
.dsh-proxy-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.dsh-proxy-input:disabled{opacity:.6}
.dsh-proxy-field-hint{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-proxy-scope{border:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.dsh-proxy-scope-legend{padding:0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dsh-proxy-option{display:flex;align-items:flex-start;gap:8px;font-size:13px;color:var(--dsw-alias-label-primary);cursor:pointer;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px}
.dsh-proxy-option:has(input:checked){border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.dsh-proxy-option input{margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary);flex-shrink:0}
.dsh-proxy-option-body{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-proxy-option-title{font-weight:600;font-size:13px}
.dsh-proxy-option-hint{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.45}
.dsh-proxy-advanced{border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
.dsh-proxy-advanced summary{cursor:pointer;font-size:13px;color:var(--dsw-alias-label-secondary);width:max-content}
.dsh-proxy-advanced-body{display:flex;flex-direction:column;gap:8px;padding-top:10px}
.dsh-proxy-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.dsh-proxy-button{box-sizing:border-box;font:inherit;font-size:13px;height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap;transition:background-color .15s ease,border-color .15s ease,color .15s ease}
.dsh-proxy-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-proxy-button:disabled{opacity:.5;cursor:default}
.dsh-proxy-primary{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);border-color:transparent}
@media (hover:hover){
.dsh-proxy-button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.dsh-proxy-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary)}
}
.dsh-proxy-error{margin:0;font-size:13px;color:var(--dsw-alias-state-error-primary)}
.dsh-proxy-ok{margin:0;font-size:13px;color:var(--dsw-alias-state-success-primary)}
.dsh-proxy-warn{margin:0;font-size:13px;color:var(--dsw-alias-state-warn-primary)}
.dsh-proxy-muted{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dsh-proxy-status{display:flex;flex-direction:column;gap:10px;padding:14px}
.dsh-proxy-status-title{margin:0;font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.dsh-proxy-status-grid{display:grid;grid-template-columns:minmax(112px,auto) 1fr;gap:6px 14px;font-size:13px}
.dsh-proxy-status-key{color:var(--dsw-alias-label-secondary)}
.dsh-proxy-status-value{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.dsh-proxy-messages{margin:0;padding:0 0 0 18px;font-size:12.5px;color:var(--dsw-alias-state-warn-primary);display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}
.dsh-proxy-foot{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
`

    /**
     * Call the Host's proxy route.
     * @param body - action payload; omitted for a read.
     * @returns the Host snapshot, plus `test` for a test action.
     */
    async function callApi(body) {
      const response = await fetch(API_PATH, body === undefined
        ? { method: 'GET', headers: { accept: 'application/json' } }
        : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      let data
      try {
        data = await response.json()
      } catch {
        data = undefined
      }
      if (!response.ok) {
        const reason = data && typeof data.error === 'string' ? data.error : `HTTP ${response.status}`
        throw new Error(reason)
      }
      if (data === undefined || typeof data.settings !== 'object' || data.settings === null) {
        throw new Error('Unexpected response from the Host')
      }
      return data
    }

    /**
     * Navigation glyph for the Network proxy settings section.
     * @param props - shell-provided `size` and `active`.
     */
    function NetworkProxyIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 36 36',
        fill: 'none',
        'aria-hidden': true,
      },
      h('circle', { cx: 22, cy: 14, r: 9.5, fill: 'url(#dsh-proxy-icon-globe)' }),
      h('path', {
        d: 'M22 4.5c3.1 2.5 4.7 5.8 4.7 9.5s-1.6 7-4.7 9.5M22 4.5c-3.1 2.5-4.7 5.8-4.7 9.5s1.6 7 4.7 9.5M12.7 14h18.6',
        stroke: '#FFFFFF',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        opacity: 0.85,
      }),
      h('path', {
        d: 'M6.5 27.5c4.2 0 6.2-4.4 8.6-8.4',
        stroke: 'url(#dsh-proxy-icon-path)',
        strokeWidth: 2.2,
        strokeLinecap: 'round',
        strokeDasharray: '0.1 4.4',
      }),
      h('circle', { cx: 6.5, cy: 27.5, r: 2.7, fill: 'url(#dsh-proxy-icon-path)' }),
      h('defs', null,
        h('linearGradient', {
          id: 'dsh-proxy-icon-globe',
          x1: 22, y1: 4.5, x2: 22, y2: 23.5, gradientUnits: 'userSpaceOnUse',
        },
        h('stop', { offset: 0, stopColor: '#69B9FF' }),
        h('stop', { offset: 1, stopColor: '#324DE2' })),
        h('linearGradient', {
          id: 'dsh-proxy-icon-path',
          x1: 6.5, y1: 18, x2: 15, y2: 28, gradientUnits: 'userSpaceOnUse',
        },
        h('stop', { offset: 0, stopColor: '#7CB7FF' }),
        h('stop', { offset: 1, stopColor: '#4A65E8' }))))
    }

    /**
     * The Settings page: one proxy setting plus live application status.
     * @param props - locale seat and the shell's close callback.
     */
    function NetworkProxyPage(props) {
      const t = props.t
      const [snapshot, setSnapshot] = useState({ settings: { enabled: false, scope: 'downloads', proxyUrl: '', noProxy: '' }, status: { engine: 'off', messages: [], caveats: [] }, store: {} })
      const [draft, setDraft] = useState({ enabled: false, scope: 'downloads', proxyUrl: '', noProxy: '' })
      const [status, setStatus] = useState('loading')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const [testing, setTesting] = useState(false)
      const [test, setTest] = useState(undefined)
      const alive = useRef(true)
      // The renderer may hand a fresh `t` on each render; keep the latest one
      // available to stable callbacks so effects cannot restart in a loop.
      const translate = useRef(t)
      translate.current = t

      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])

      const adopt = useCallback((data) => {
        setSnapshot(data)
        setDraft({
          enabled: data.settings.enabled === true,
          scope: data.settings.scope === 'all' ? 'all' : 'downloads',
          proxyUrl: typeof data.settings.proxyUrl === 'string' ? data.settings.proxyUrl : '',
          noProxy: typeof data.settings.noProxy === 'string' ? data.settings.noProxy : '',
        })
      }, [])

      const refresh = useCallback(async () => {
        setStatus('loading')
        setError('')
        setNotice('')
        try {
          const data = await callApi()
          if (!alive.current) return
          adopt(data)
          setStatus('ready')
        } catch (cause) {
          if (!alive.current) return
          setError(`${translate.current('loadFailed')} ${cause instanceof Error ? cause.message : String(cause)}`)
          setStatus('error')
        }
      }, [adopt])

      useEffect(() => { void refresh() }, [refresh])

      const dirty = draft.enabled !== snapshot.settings.enabled
        || (draft.scope === 'all') !== (snapshot.settings.scope === 'all')
        || draft.proxyUrl.trim() !== snapshot.settings.proxyUrl
        || draft.noProxy.trim() !== snapshot.settings.noProxy

      /** Apply one edit to the draft; a previous test result no longer describes it. */
      const editDraft = (patch) => {
        setDraft(current => ({ ...current, ...patch }))
        setNotice('')
        setTest(undefined)
      }

      const save = useCallback(async (event) => {
        if (event !== undefined) event.preventDefault()
        if (busy) return
        const enabled = draft.enabled === true
        const proxyUrl = draft.proxyUrl.trim()
        if (enabled && proxyUrl === '') {
          setError(translate.current('emptyUrlRequired'))
          return
        }
        setBusy(true)
        setError('')
        setNotice('')
        setTest(undefined)
        try {
          const data = await callApi({ action: 'save', enabled, scope: draft.scope, proxyUrl, noProxy: draft.noProxy.trim() })
          if (!alive.current) return
          adopt(data)
          setStatus('ready')
          setNotice(translate.current(data.settings.enabled === true ? 'saved' : 'savedOff'))
        } catch (cause) {
          if (!alive.current) return
          setError(`${translate.current('saveFailed')} ${cause instanceof Error ? cause.message : String(cause)}`)
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [adopt, busy, draft])

      const runTest = useCallback(async () => {
        if (testing || busy) return
        setTesting(true)
        setError('')
        setNotice('')
        try {
          const data = await callApi({ action: 'test' })
          if (!alive.current) return
          // The test reports the applied routing; it must not discard edits the user
          // has not saved yet, so only the snapshot is replaced here.
          setSnapshot(data)
          setStatus('ready')
          setTest(data.test)
        } catch (cause) {
          if (!alive.current) return
          const reason = cause instanceof Error ? cause.message : String(cause)
          setError(translate.current('testRequestFailed', { error: reason }))
        } finally {
          if (alive.current) setTesting(false)
        }
      }, [busy, testing])

      const revert = () => {
        setDraft({
          enabled: snapshot.settings.enabled === true,
          scope: snapshot.settings.scope === 'all' ? 'all' : 'downloads',
          proxyUrl: typeof snapshot.settings.proxyUrl === 'string' ? snapshot.settings.proxyUrl : '',
          noProxy: typeof snapshot.settings.noProxy === 'string' ? snapshot.settings.noProxy : '',
        })
        setError('')
        setNotice('')
        setTest(undefined)
      }

      const live = snapshot.status ?? { engine: 'off', messages: [], caveats: [] }
      const proxying = live.downloads === 'proxied'
      const engineText = live.engine === 'builtin'
        ? t('engineBuiltin')
        : live.engine === 'environment'
          ? t('engineEnvironment')
          : live.engine === 'rejected' ? t('engineRejected') : t('engineOff')

      const testResult = test === undefined ? null : (() => {
        if (!test.ok) {
          return h('p', { className: 'dsh-proxy-error', role: 'status' },
            t('testFailed', { ms: String(test.ms ?? 0), error: test.error ?? `HTTP ${String(test.status)}` }))
        }
        if (test.mode === 'proxy-socket') {
          return h('p', { className: 'dsh-proxy-ok', role: 'status' },
            t(snapshot.settings.enabled ? 'testProxyReachable' : 'testProxyReachableOff', { ms: String(test.ms ?? 0) }))
        }
        if (test.proxied === true) {
          return h('p', { className: 'dsh-proxy-ok', role: 'status' },
            t('testProxied', { proxy: test.proxy ?? draft.proxyUrl, ms: String(test.ms ?? 0) }))
        }
        if (test.proxied === false) return h('p', { className: 'dsh-proxy-warn', role: 'status' }, t('testDirect'))
        return h('p', { className: 'dsh-proxy-muted', role: 'status' }, t('testUnverified'))
      })()

      const messages = Array.isArray(live.messages) ? live.messages.filter(message => typeof message === 'string') : []
      const caveats = Array.isArray(live.caveats) ? live.caveats : []
      // The environment engine is the intended state in downloads scope and only a
      // degraded state when "all" could not load the built-in policy engine.
      const showFallback = live.engine === 'environment' && snapshot.settings.scope === 'all'
      const showWindowsCaveat = caveats.includes('windows-duplicate-env')
      const showAmbientCaveat = caveats.includes('ambient-host-proxy') && typeof live.hostProxy === 'string'
      // A policy that is active while this one probe destination stays direct means the
      // bypass list matched it, not that the setting failed.
      const showHostBypassed = live.engine === 'builtin' && live.hostRequests !== 'proxied' && !showAmbientCaveat
      const storeWarning = snapshot.store !== undefined && snapshot.store !== null
        && typeof snapshot.store.warning === 'object' && snapshot.store.warning !== null
        ? snapshot.store.warning
        : undefined
      let storeWarningText = ''
      if (storeWarning !== undefined) {
        const detail = typeof storeWarning.message === 'string' ? storeWarning.message : ''
        if (storeWarning.code === 'corrupt') storeWarningText = t('warningCorrupt')
        else if (storeWarning.code === 'unreadable') storeWarningText = t('warningUnreadable', { error: detail })
        else if (storeWarning.code === 'invalid-settings') storeWarningText = t('warningInvalidSettings', { error: detail })
      }
      const statusRows = [
        [t('engineLabel'), engineText],
        [t('downloadsLabel'), proxying ? t('viaProxy', { proxy: live.proxy ?? draft.proxyUrl }) : t('direct')],
        [t('hostLabel'), live.hostRequests === 'proxied'
          ? t('viaProxy', { proxy: live.hostProxy ?? live.proxy ?? draft.proxyUrl })
          : t('direct')],
      ]

      return h('div', { className: 'dsh-proxy-page' },
        h('style', null, STYLES),
        h('header', { className: 'dsh-proxy-header' },
          h('div', null,
            h('h2', { className: 'dsh-proxy-title' }, t('title')),
            h('p', { className: 'dsh-proxy-hint' }, t('hint'))),
          h('span', { className: 'dsh-proxy-badge', 'data-on': snapshot.settings.enabled ? 'true' : 'false' },
            snapshot.settings.enabled ? t('badgeOn') : t('badgeOff'))),
        status === 'ready'
          ? h('form', { className: 'dsh-proxy-card dsh-proxy-form', onSubmit: save },
            h('div', { className: 'dsh-proxy-switchrow' },
              h('div', null,
                h('div', { className: 'dsh-proxy-row-title' }, t('useProxy')),
                h('p', { className: 'dsh-proxy-row-hint' }, t('useProxyHint'))),
              h('button', {
                type: 'button',
                role: 'switch',
                'aria-checked': draft.enabled,
                'aria-label': t('useProxy'),
                className: 'dsh-proxy-switch',
                'data-on': draft.enabled ? 'true' : 'false',
                disabled: busy,
                onClick: () => { editDraft({ enabled: !draft.enabled }) },
              }, h('span', { className: 'dsh-proxy-switch-knob' }))),
            h('label', { className: 'dsh-proxy-field' },
              h('span', null, t('proxyLabel')),
              h('input', {
                className: 'dsh-proxy-input',
                type: 'text',
                value: draft.proxyUrl,
                placeholder: t('proxyPlaceholder'),
                spellCheck: false,
                autoComplete: 'off',
                disabled: busy,
                onChange: (event) => { editDraft({ proxyUrl: event.target.value }) },
              })),
            h('p', { className: 'dsh-proxy-field-hint' }, t('proxyHint')),
            h('fieldset', { className: 'dsh-proxy-scope' },
              h('legend', { className: 'dsh-proxy-scope-legend' }, t('scopeLabel')),
              h('label', { className: 'dsh-proxy-option' },
                h('input', {
                  type: 'radio',
                  name: 'dsh-proxy-scope',
                  checked: draft.scope !== 'all',
                  disabled: busy,
                  onChange: () => { editDraft({ scope: 'downloads' }) },
                }),
                h('span', { className: 'dsh-proxy-option-body' },
                  h('span', { className: 'dsh-proxy-option-title' }, t('scopeDownloads')),
                  h('span', { className: 'dsh-proxy-option-hint' }, t('scopeDownloadsHint')))),
              h('label', { className: 'dsh-proxy-option' },
                h('input', {
                  type: 'radio',
                  name: 'dsh-proxy-scope',
                  checked: draft.scope === 'all',
                  disabled: busy,
                  onChange: () => { editDraft({ scope: 'all' }) },
                }),
                h('span', { className: 'dsh-proxy-option-body' },
                  h('span', { className: 'dsh-proxy-option-title' }, t('scopeAll')),
                  h('span', { className: 'dsh-proxy-option-hint' }, t('scopeAllHint'))))),
            h('details', { className: 'dsh-proxy-advanced' },
              h('summary', null, t('advanced')),
              h('div', { className: 'dsh-proxy-advanced-body' },
                h('label', { className: 'dsh-proxy-field' },
                  h('span', null, t('bypassLabel')),
                  h('input', {
                    className: 'dsh-proxy-input',
                    type: 'text',
                    value: draft.noProxy,
                    placeholder: t('bypassPlaceholder'),
                    spellCheck: false,
                    autoComplete: 'off',
                    disabled: busy,
                    onChange: (event) => { editDraft({ noProxy: event.target.value }) },
                  })),
                h('p', { className: 'dsh-proxy-field-hint' }, t('bypassHint')))),
            error === '' ? null : h('p', { className: 'dsh-proxy-error', role: 'alert' }, error),
            notice === '' ? null : h('p', { className: 'dsh-proxy-ok', role: 'status' }, notice),
            testResult,
            h('div', { className: 'dsh-proxy-actions' },
              dirty
                ? h('button', {
                  type: 'button',
                  className: 'dsh-proxy-button',
                  disabled: busy || testing,
                  onClick: revert,
                }, t('revert'))
                : null,
              h('button', {
                type: 'button',
                className: 'dsh-proxy-button',
                disabled: busy || testing,
                onClick: () => { void runTest() },
              }, testing ? t('testing') : t('test')),
              h('button', {
                type: 'submit',
                className: 'dsh-proxy-button dsh-proxy-primary',
                disabled: busy || testing,
              }, busy ? t('saving') : t('save'))))
          : h('div', { className: 'dsh-proxy-card dsh-proxy-form' },
            status === 'loading'
              ? h('p', { className: 'dsh-proxy-muted' }, t('loading'))
              : [
                h('p', { key: 'failed', className: 'dsh-proxy-error', role: 'alert' }, error === '' ? t('loadFailed') : error),
                h('div', { key: 'actions', className: 'dsh-proxy-actions' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-proxy-button',
                    onClick: () => { void refresh() },
                  }, t('retry'))),
              ]),
        h('section', { className: 'dsh-proxy-card dsh-proxy-status' },
          h('h3', { className: 'dsh-proxy-status-title' }, t('statusTitle')),
          h('div', { className: 'dsh-proxy-status-grid' },
            statusRows.map(([key, value]) => [
              h('div', { key: `k-${key}`, className: 'dsh-proxy-status-key' }, key),
              h('div', { key: `v-${key}`, className: 'dsh-proxy-status-value' }, value),
            ])),
          storeWarningText === '' ? null : h('p', { className: 'dsh-proxy-warn', role: 'status' }, storeWarningText),
          messages.length === 0
            ? null
            : h('div', null,
              h('p', { className: 'dsh-proxy-row-hint' }, t('diagnostics')),
              h('ul', { className: 'dsh-proxy-messages' }, messages.map((message, index) => h('li', { key: String(index) }, message)))),
          showWindowsCaveat ? h('p', { className: 'dsh-proxy-warn' }, t('caveatWindows')) : null,
          showHostBypassed ? h('p', { className: 'dsh-proxy-muted' }, t('hostBypassedNote')) : null,
          showAmbientCaveat ? h('p', { className: 'dsh-proxy-warn' }, t('caveatAmbientHostProxy', { proxy: live.hostProxy })) : null,
          showFallback ? h('p', { className: 'dsh-proxy-warn' }, t('fallbackNote')) : null,
          snapshot.settings.enabled ? null : h('p', { className: 'dsh-proxy-muted' }, t('disabledNote'))),
        h('p', { className: 'dsh-proxy-foot' },
          typeof snapshot.store?.file === 'string' && snapshot.store.file !== ''
            ? `${t('storeLabel')}: ${snapshot.store.file}`
            : ''))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-proxy-settings: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'proxy',
          order: 16,
          label: () => t('nav'),
          locale: NS,
        }, NetworkProxyPage))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'proxy',
          order: 16,
        }, NetworkProxyIcon))
      },
    }
  },
})
