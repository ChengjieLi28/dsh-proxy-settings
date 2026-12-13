#!/usr/bin/env node
/**
 * Validate the repository before CI, packing, and release.
 *
 * This is a dependency-free structural check: it proves the manifest, the
 * bundle patch, the locale files, the icon, the READMEs, and (when present) the
 * market index have the shape DSH expects. DSH itself performs the authoritative
 * package-config validation when a user installs the bundle.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const failures = []

/** Record one failed expectation. */
function fail(message) {
  failures.push(message)
}

/** Read one required UTF-8 file. */
function read(relative) {
  const file = join(root, relative)
  if (!existsSync(file)) {
    fail(`missing ${relative}`)
    return ''
  }
  const text = readFileSync(file, 'utf8')
  if (text.startsWith('\uFEFF')) fail(`${relative} starts with a UTF-8 BOM`)
  return text
}

/** Read one required JSON file. */
function readJson(relative) {
  const text = read(relative)
  try {
    return JSON.parse(text)
  } catch (error) {
    fail(`${relative} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
    return {}
  }
}

// Manifest and bundle patch.
const pkg = readJson('package.json')
if (typeof pkg.name !== 'string' || pkg.name === '') fail('package.json has no name')
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(pkg.version))) fail('package.json version is not SemVer')
for (const field of ['description', 'license', 'author', 'homepage', 'repository.url']) {
  if (field.split('.').reduce((value, key) => value?.[key], pkg) === undefined) fail(`package.json has no ${field}`)
}
for (const file of ['plugin.js', 'client.js', 'cordis.patch.yml', 'icon.svg']) {
  if (!existsSync(join(root, file))) fail(`manifest runtime file is missing: ${file}`)
}
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') fail('dsh.bundle.patch must be ./cordis.patch.yml')
if (pkg.dsh?.client?.platform !== 'web') fail('dsh.client.platform must be web')
for (const field of ['main', 'engines.dsh', 'peerDependencies']) {
  if (field.split('.').reduce((value, key) => value?.[key], pkg) === undefined) fail(`package.json has no ${field}`)
}
if (pkg.main !== 'plugin.js') fail('package.json main must be plugin.js')
for (const path of ['plugin.js', 'client.js', 'cordis.patch.yml', 'locale', 'icon.svg', 'README.md', 'README.zh.md', 'CHANGELOG.md', 'LICENSE']) {
  if (!Array.isArray(pkg.files) || !pkg.files.includes(path)) fail(`package.json files[] does not include ${path}`)
}

// The patch row must name this package so the client module registry resolves the entry.
const patch = read('cordis.patch.yml')
if (!patch.includes(`name: '${pkg.name}'`)) fail(`cordis.patch.yml does not insert a row named ${pkg.name}`)

// Locale display metadata shown by Plugin Manager and the market.
for (const locale of ['en', 'zh']) {
  const dictionary = readJson(`locale/${locale}.json`)
  if (typeof dictionary.meta?.title !== 'string' || dictionary.meta.title === '') fail(`locale/${locale}.json meta.title is missing`)
  if (typeof dictionary.meta?.description !== 'string' || dictionary.meta.description === '') fail(`locale/${locale}.json meta.description is missing`)
}

// Documentation and artwork.
if (!read('README.md').startsWith('#')) fail('README.md does not start with a heading')
if (!read('README.zh.md').startsWith('#')) fail('README.zh.md does not start with a heading')
if (!read('CHANGELOG.md').startsWith('#')) fail('CHANGELOG.md does not start with a heading')
if (!read('LICENSE').includes('MIT License')) fail('LICENSE is not the MIT license text')
if (!/^<svg[\s>]/u.test(read('icon.svg').trim())) fail('icon.svg is not an SVG document')

// JavaScript syntax of both faces.
for (const file of ['plugin.js', 'client.js']) {
  try {
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' })
  } catch (error) {
    fail(`${file} fails node --check: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// The market index is optional before the first release, but must be coherent when present.
if (existsSync(join(root, 'index.json'))) {
  const index = readJson('index.json')
  if (index.format !== 1) fail('index.json format must be 1')
  if (index.plugins?.length !== 1) fail('index.json must list exactly one plugin')
  const plugin = index.plugins?.[0] ?? {}
  if (plugin.name !== pkg.name) fail(`index.json plugin name must be ${pkg.name}`)
  if (plugin.icon !== 'icon.svg') fail('index.json icon must be icon.svg')
  if (!Array.isArray(plugin.versions) || plugin.versions.length === 0) fail('index.json has no versions')
  for (const version of plugin.versions ?? []) {
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version.version ?? '')) fail('index.json has a non-SemVer version')
    if (!Number.isInteger(version.publishTimestamp) || version.publishTimestamp <= 0) fail('index.json has an invalid publishTimestamp')
    if (version.source?.type !== 'git') fail('index.json versions must use a git source')
    if (!/^https:\/\//.test(version.source?.url ?? '')) fail('index.json git source must be an https URL')
    if (!/^[0-9a-f]{40}$/.test(version.source?.commit ?? '')) fail('index.json git source needs a 40-hex commit')
    if (typeof version.engines?.dsh !== 'string' || version.engines.dsh === '') fail('index.json version needs engines.dsh')
  }
}

if (failures.length > 0) {
  for (const message of failures) console.error(`- ${message}`)
  process.exit(1)
}
console.log(`validated ${pkg.name}@${pkg.version}`)
