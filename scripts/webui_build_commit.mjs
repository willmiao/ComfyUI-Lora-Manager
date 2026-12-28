#!/usr/bin/env node
/**
 * Rebuild the Studio Console SPA from committed HEAD sources and commit only
 * the generated static/webui bundle as its own commit.
 *
 * Nightly users pull main directly, so main must always carry built artifacts.
 * Local verification builds may leave static/webui dirty; this script makes
 * the artifact commit deterministic and keeps generated files out of source
 * commits.
 *
 * Usage:
 *   node scripts/webui_build_commit.mjs [--push]
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..')
const ARTIFACT_PREFIX = 'static/webui/'
const REBUILD_MESSAGE = 'chore(webui): rebuild static bundle'

function git(args, { allowFailure = false, encoding = 'utf8' } = {}) {
  const result = spawnSync('git', args, {
    cwd: REPO_ROOT,
    encoding: encoding === 'buffer' ? undefined : encoding,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) throw result.error
  if (result.status !== 0 && !allowFailure) {
    const stderr = result.stderr ? String(result.stderr).trim() : ''
    throw new Error(`git ${args.join(' ')} failed${stderr ? `: ${stderr}` : ''}`)
  }
  return result
}

function splitNul(output) {
  return String(output || '')
    .split('\0')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function fail(message) {
  console.error(`webui_build_commit: ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const opts = { push: false }
  for (const arg of argv) {
    if (arg === '--push') opts.push = true
    else fail(`unknown argument: ${arg}\nUsage: node scripts/webui_build_commit.mjs [--push]`)
  }
  return opts
}

function requireNoStagedChanges() {
  const result = git(['diff', '--cached', '--quiet'], { allowFailure: true })
  if (result.status === 1) {
    const staged = splitNul(git(['diff', '--cached', '--name-only', '-z']).stdout)
    fail(
      [
        'there are staged changes; finish or unstage them before building the artifact commit.',
        ...staged.slice(0, 20).map((file) => `  - ${file}`),
        staged.length > 20 ? `  ... and ${staged.length - 20} more` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }
  if (result.status !== 0) fail('could not inspect the git index')
}

function requireOnlyArtifactChangesDirty() {
  const tracked = splitNul(git(['diff', '--name-only', '--no-renames', '-z', 'HEAD']).stdout)
  const untracked = splitNul(git(['ls-files', '--others', '--exclude-standard', '-z']).stdout)
  const unexpected = [...new Set([...tracked, ...untracked])].filter((file) => !file.startsWith(ARTIFACT_PREFIX))
  if (unexpected.length > 0) {
    fail(
      [
        'webui source/test changes must be committed before building the artifact commit.',
        'Uncommitted paths outside static/webui/:',
        ...unexpected.slice(0, 20).map((file) => `  - ${file}`),
        unexpected.length > 20 ? `  ... and ${unexpected.length - 20} more` : null,
        'Commit those changes first, then rerun npm run webui:build-commit.',
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }
}

function runBuild() {
  const buildCwd = path.join(REPO_ROOT, 'webui')
  let result
  if (process.platform === 'win32') {
    // Node 24 on Windows refuses to spawn .cmd files without a shell. Run npm's
    // JS CLI with the current Node binary instead.
    const npmCli =
      process.env.npm_execpath ||
      path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    if (!existsSync(npmCli)) {
      fail('could not locate npm-cli.js; run this script through npm (npm run webui:build-commit).')
    }
    result = spawnSync(process.execPath, [npmCli, 'run', 'build'], {
      cwd: buildCwd,
      env: process.env,
      stdio: 'inherit',
    })
  } else {
    result = spawnSync('npm', ['run', 'build'], {
      cwd: buildCwd,
      env: process.env,
      stdio: 'inherit',
    })
  }
  if (result.error) throw result.error
  if (result.status !== 0) {
    fail(`webui build failed with exit code ${result.status ?? 'unknown'}`)
  }
}

function commitArtifacts() {
  git(['add', '-A', '--', 'static/webui'], { encoding: 'utf8' })
  const staged = git(['diff', '--cached', '--name-only', '-z']).stdout
  const paths = splitNul(staged)
  if (paths.length === 0) {
    console.log('webui_build_commit: static/webui is up to date; no rebuild commit needed.')
    return false
  }
  const unexpected = paths.filter((file) => !file.startsWith(ARTIFACT_PREFIX))
  if (unexpected.length > 0) {
    fail(`refusing to commit staged paths outside static/webui/:\n${unexpected.map((f) => `  - ${f}`).join('\n')}`)
  }
  git(['commit', '-m', REBUILD_MESSAGE], { encoding: 'utf8' })
  console.log(`webui_build_commit: committed ${paths.length} artifact change(s) as "${REBUILD_MESSAGE}".`)
  return true
}

function verifyArtifacts() {
  const result = spawnSync(process.execPath, [path.join(SCRIPT_DIR, 'check_webui_build.mjs'), '--verify'], {
    cwd: REPO_ROOT,
    env: process.env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) fail('clean-build verification failed after committing artifacts')
}

function pushBranch() {
  const result = spawnSync('git', ['push'], {
    cwd: REPO_ROOT,
    env: process.env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) fail('git push failed')
}

const options = parseArgs(process.argv.slice(2))

try {
  requireNoStagedChanges()
  requireOnlyArtifactChangesDirty()
  runBuild()
  commitArtifacts()
  verifyArtifacts()
  if (options.push) pushBranch()
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
