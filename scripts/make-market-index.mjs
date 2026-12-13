#!/usr/bin/env node
/**
 * Build or update this project's plugin market index (DSH plugin index format 1).
 *
 * The index is the file a user adds under Plugins → Discover → Add index source.
 * Each listed version points at one commit-pinned Git source, so the discovery
 * entry installs exactly the released tree without an npm registry.
 *
 * Usage:
 *   node scripts/make-market-index.mjs --version 0.1.1 --commit <40-hex-sha> [--timestamp <unix-seconds>]
 *
 * Defaults: `--version` from package.json, `--commit` from `git rev-parse HEAD`,
 * `--timestamp` from the current time, `--engines` from `package.json`'s
 * `engines.dsh`. The release workflow passes `--engines` explicitly because it
 * regenerates the index from `main`, whose `package.json` still names the
 * previously released version. The file is written to `index.json` beside
 * package.json and merged with any versions already listed there.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

/** Market copy for this index; the package's locale files carry the plugin-page copy. */
const INDEX_TITLE = { en: 'Network proxy for DeepSeek Harness', zh: 'DeepSeek Harness 网络代理' }
const INDEX_DESCRIPTION = {
  en: 'Set an HTTP proxy in Settings for DSH downloads: plugin installs and updates (pnpm), the plugin market, and DSH\'s own outbound requests.',
  zh: '在设置里为 DSH 的下载配置 HTTP 代理：安装和更新插件（pnpm）、插件市场与 DSH 自身的出站请求都会使用它。',
}

/** Read one CLI option. */
function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return fallback
  const value = process.argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`missing value for --${name}`)
  return value
}

/** Compare two plain SemVer versions for descending ordering. */
function compareVersions(left, right) {
  const parse = value => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value)
    if (match === null) throw new Error(`not a SemVer version: ${value}`)
    return { parts: [Number(match[1]), Number(match[2]), Number(match[3])], prerelease: match[4] ?? '' }
  }
  const a = parse(left)
  const b = parse(right)
  for (let index = 0; index < 3; index += 1) {
    if (a.parts[index] !== b.parts[index]) return b.parts[index] - a.parts[index]
  }
  if (a.prerelease === b.prerelease) return 0
  if (a.prerelease === '') return -1
  if (b.prerelease === '') return 1
  return a.prerelease < b.prerelease ? 1 : -1
}

const pkg = readJson(join(root, 'package.json'))
const en = readJson(join(root, 'locale', 'en.json'))
const zh = readJson(join(root, 'locale', 'zh.json'))
const version = option('version', pkg.version)
const commit = option('commit', execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim())
const timestamp = Number(option('timestamp', String(Math.floor(Date.now() / 1000))))
const engines = option('engines', typeof pkg.engines?.dsh === 'string' ? pkg.engines.dsh : '')

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`invalid version ${version}`)
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`commit must be a 40-character lowercase hex SHA, got ${commit}`)
if (!Number.isSafeInteger(timestamp) || timestamp <= 0) throw new Error(`invalid timestamp ${timestamp}`)

const repositoryUrl = String(pkg.repository.url).replace(/^git\+/, '').replace(/\.git$/, '')
const indexFile = join(root, 'index.json')
const previous = existsSync(indexFile) ? readJson(indexFile) : undefined
const previousVersions = Array.isArray(previous?.plugins?.[0]?.versions) ? previous.plugins[0].versions : []
const versions = previousVersions.filter(candidate => candidate.version !== version)
const enginesRange = engines.trim()
versions.push({
  version,
  publishTimestamp: timestamp,
  source: { type: 'git', url: repositoryUrl, commit },
  ...enginesRange === '' ? {} : { engines: { dsh: enginesRange } },
})
versions.sort((left, right) => compareVersions(left.version, right.version))

const index = {
  format: 1,
  title: INDEX_TITLE,
  description: INDEX_DESCRIPTION,
  plugins: [
    {
      name: pkg.name,
      title: { en: en.meta.title, zh: zh.meta.title },
      description: { en: en.meta.description, zh: zh.meta.description },
      icon: 'icon.svg',
      author: typeof pkg.author === 'string' ? pkg.author : pkg.author.name,
      homepage: pkg.homepage,
      repository: { url: repositoryUrl },
      versions,
    },
  ],
}

writeJson(indexFile, index)
console.log(`wrote ${indexFile} with ${versions.length} version(s): ${versions.map(entry => entry.version).join(', ')}`)
