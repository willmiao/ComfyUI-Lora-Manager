#!/usr/bin/env node
/**
 * Consistency checks between the Studio Console SPA source (webui/) and its
 * tracked production build output (static/webui/).
 *
 * Usage:
 *   node scripts/check_webui_build.mjs --staged        # fast git-index check that static/webui/ is not staged (Ubuntu CI builds it)
 *   node scripts/check_webui_build.mjs --verify        # optional clean build into temp dir + byte diff on this host
 *   node scripts/check_webui_build.mjs --verify --root <dir>   # run against another checkout
 *
 * Note: Vite/rolldown JS chunk hashes differ between Windows and Linux builds,
 * so --verify is only a byte-exact check on the platform/build env that produced
 * static/webui. Normal CI flow: PRs push source only; Ubuntu CI rebuilds and
 * commits static/webui on main automatically.
 */
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..')

const BUILD_INPUT_PREFIXES = ['webui/src/', 'webui/public/']
const BUILD_INPUT_FILE_RE = /^webui\/(?:index\.html|package(?:-lock)?\.json|vite\.config\..+|tsconfig(?:\..+)?\.json|tailwind\.config\..+)$/
const ARTIFACT_PREFIX = 'static/webui/'

function isBuildInput(relPath) {
  if (BUILD_INPUT_PREFIXES.some((prefix) => relPath.startsWith(prefix))) return true
  return BUILD_INPUT_FILE_RE.test(relPath)
}

function printUsage() {
  console.error('Usage: node scripts/check_webui_build.mjs (--staged | --verify) [--root <repoRoot>]')
}

function parseArgs(argv) {
  const opts = { mode: null, root: DEFAULT_ROOT }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--staged' || arg === '--verify') {
      opts.mode = arg.slice(2)
    } else if (arg === '--root' && argv[i + 1]) {
      opts.root = path.resolve(argv[i + 1])
      i += 1
    } else {
      return null
    }
  }
  return opts.mode ? opts : null
}

function runStaged(repoRoot) {
  const out = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=ACDMRT', '-z'],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const staged = out
    .split('\0')
    .map((p) => p.trim().replace(/\\/g, '/'))
    .filter(Boolean)

  const inputs = staged.filter(isBuildInput)
  const artifacts = staged.filter((p) => p.startsWith(ARTIFACT_PREFIX))
  const nonArtifacts = staged.filter((p) => !p.startsWith(ARTIFACT_PREFIX))

  // Local commits never stage static/webui; Ubuntu CI builds and commits it on main.
  if (artifacts.length > 0) {
    const preview = artifacts.slice(0, 15).map((f) => `  - ${f}`).join('\n')
    const more = artifacts.length > 15 ? `\n  ... and ${artifacts.length - 15} more` : ''
    console.error(
      [
        'Error: staged changes include static/webui/ build artifacts.',
        '',
        'Ubuntu CI builds and commits static/webui/ on main. Unstage it and commit source only:',
        '  git restore --staged static/webui',
        '',
        'Staged paths:',
        preview + more,
      ].join('\n'),
    )
    process.exitCode = 1
    return
  }

  console.log(
    `check_webui_build: staged check OK (no static/webui files staged; ${nonArtifacts.length} non-artifact file(s), ${inputs.length} build-input file(s)).`,
  )
}

function collectTreeHashes(dir) {
  const result = new Map()
  function walk(current, prefix) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(full, rel)
      else if (entry.isFile()) {
        result.set(rel, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'))
      }
    }
  }
  if (fs.existsSync(dir)) walk(dir, '')
  return result
}

function runVerify(repoRoot) {
  const webuiDir = path.join(repoRoot, 'webui')
  const viteBin = path.join(webuiDir, 'node_modules', 'vite', 'bin', 'vite.js')
  const committedDir = path.join(repoRoot, 'static', 'webui')

  if (!fs.existsSync(viteBin)) {
    console.error(`Error: Vite is not installed at ${viteBin}. Run "npm ci" inside webui/ first.`)
    process.exitCode = 1
    return
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-webui-verify-'))
  const tempOut = path.join(tmpRoot, 'dist')
  try {
    // Build into a temp dir so the committed static/webui is never overwritten
    // before comparison. --emptyOutDir applies to the temp dir only.
    execFileSync(
      process.execPath,
      [viteBin, 'build', '--outDir', tempOut, '--emptyOutDir'],
      { cwd: webuiDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000, maxBuffer: 16 * 1024 * 1024 },
    )
  } catch (err) {
    if (err.stdout) process.stderr.write(err.stdout)
    if (err.stderr) process.stderr.write(err.stderr)
    console.error('Error: temporary webui build failed; static/webui could not be verified.')
    fs.rmSync(tmpRoot, { recursive: true, force: true })
    process.exitCode = 1
    return
  }

  try {
    const expected = collectTreeHashes(tempOut)
    const actual = collectTreeHashes(committedDir)
    const missing = []
    const changed = []
    for (const [rel, hash] of expected) {
      if (!actual.has(rel)) missing.push(rel)
      else if (actual.get(rel) !== hash) changed.push(rel)
    }
    const extra = [...actual.keys()].filter((rel) => !expected.has(rel))

    if (missing.length || extra.length || changed.length) {
      const section = (title, items) =>
        items.length ? `${title} (${items.length}):\n${items.slice(0, 20).map((f) => `  - ${f}`).join('\n')}${items.length > 20 ? `\n  ... and ${items.length - 20} more` : ''}` : null
      console.error(
        [
          'Error: static/webui does not match a clean build of current webui sources.',
          '',
          section('Changed files', changed),
          section('Missing from static/webui', missing),
          section('Extra / stale files in static/webui', extra),
          '',
          'Note: static/webui byte hashes differ between Windows and Linux builds. Normal PR commits',
          'contain webui/ source and tests only (leave local `npm run build` output uncommitted);',
          'Ubuntu CI rebuilds and commits static/webui on main automatically.',
          '',
        ].filter((line) => line !== null).join('\n'),
      )
      process.exitCode = 1
      return
    }

    console.log(`check_webui_build: static/webui matches clean build of webui sources (${expected.size} files).`)
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
}

const options = parseArgs(process.argv.slice(2))
if (!options) {
  printUsage()
  process.exit(2)
}

try {
  if (options.mode === 'staged') runStaged(options.root)
  else runVerify(options.root)
} catch (err) {
  if (err.stderr) process.stderr.write(String(err.stderr))
  console.error(`Error: check_webui_build failed: ${err.message}`)
  process.exitCode = 1
}
