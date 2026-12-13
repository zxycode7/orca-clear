#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const MANIFEST_SCHEMA_VERSION = 'orca-release-sha256-v1'
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i
const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:/
const DEFAULT_TIMEOUT_MS = 120_000

function defaultRunCommand(program, args) {
  const result = spawnSync(program, args, {
    encoding: 'utf8',
    timeout: DEFAULT_TIMEOUT_MS,
    windowsHide: true
  })
  if (result.error) {
    return {
      status: null,
      stdout: result.stdout ?? '',
      stderr: result.error.message
    }
  }
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? ''
  }
}

export function sha256File(filePath) {
  const bytes = readFileSync(filePath)
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length
  }
}

/** Reject absolute paths, drive letters, NUL bytes, and parent directory traversals in manifest entries. */
export function assertSafeManifestRelativePath(rawFile) {
  if (typeof rawFile !== 'string' || rawFile.trim().length === 0) {
    throw new Error('Manifest entry filename must be a non-empty string')
  }
  const normalized = rawFile.replaceAll('\\', '/')
  if (
    normalized.includes('\0') ||
    isAbsolute(rawFile) ||
    normalized.startsWith('/') ||
    WINDOWS_DRIVE_PATTERN.test(normalized)
  ) {
    throw new Error(`Manifest entry must be a relative path: ${rawFile}`)
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '..' || segment === '' || segment === '.')) {
    throw new Error(`Manifest entry contains forbidden path traversal segment: ${rawFile}`)
  }
  return normalized
}

export function parseSha256Manifest(content, manifestPath = 'SHA256SUMS.txt') {
  const trimmed = content.trim()
  if (manifestPath.endsWith('.json') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed)
    if (!parsed || !Array.isArray(parsed.artifacts)) {
      throw new Error(`JSON manifest ${manifestPath} must contain an "artifacts" array`)
    }
    const entries = []
    const seen = new Set()
    for (const item of parsed.artifacts) {
      const file = assertSafeManifestRelativePath(item?.file)
      if (typeof item?.sha256 !== 'string' || !SHA256_HEX_PATTERN.test(item.sha256)) {
        throw new Error(`Invalid SHA-256 digest for ${file}: ${String(item?.sha256)}`)
      }
      if (seen.has(file)) {
        throw new Error(`Duplicate manifest entry for ${file}`)
      }
      seen.add(file)
      entries.push({
        file,
        sha256: item.sha256.toLowerCase(),
        ...(typeof item.bytes === 'number' ? { bytes: item.bytes } : {})
      })
    }
    return entries
  }

  const entries = []
  const seen = new Set()
  for (const rawLine of content.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line)
    if (!match) {
      throw new Error(`Malformed SHA-256 manifest line in ${manifestPath}: ${line}`)
    }
    const sha256 = match[1].toLowerCase()
    const file = assertSafeManifestRelativePath(match[2].trim())
    if (seen.has(file)) {
      throw new Error(`Duplicate manifest entry for ${file}`)
    }
    seen.add(file)
    entries.push({ file, sha256 })
  }
  if (entries.length === 0) {
    throw new Error(`SHA-256 manifest ${manifestPath} contains no entries`)
  }
  return entries
}

export function generateSha256Manifest(
  artifactPaths,
  { format = 'text', platform = 'unknown' } = {}
) {
  const rows = artifactPaths.map((artifactPath) => {
    const resolved = resolve(artifactPath)
    const { sha256, bytes } = sha256File(resolved)
    return { file: basename(resolved), sha256, bytes, platform }
  })
  if (format === 'json') {
    return `${JSON.stringify({ schemaVersion: MANIFEST_SCHEMA_VERSION, generatedAt: new Date().toISOString(), artifacts: rows }, null, 2)}\n`
  }
  return `${rows.map((row) => `${row.sha256} *${row.file}`).join('\n')}\n`
}

export function verifySha256Manifest(manifestPath, baseDir, requiredArtifactNames = []) {
  const raw = readFileSync(manifestPath, 'utf8')
  const entries = parseSha256Manifest(raw, manifestPath)
  const verified = []
  const failures = []
  const listed = new Set()

  for (const entry of entries) {
    listed.add(entry.file)
    const fullPath = resolve(baseDir, entry.file)
    let actual
    try {
      actual = sha256File(fullPath)
    } catch (error) {
      failures.push(`Missing or unreadable artifact ${entry.file}: ${error.message}`)
      continue
    }
    if (actual.sha256 !== entry.sha256) {
      failures.push(
        `SHA-256 mismatch for ${entry.file}: expected ${entry.sha256}, actual ${actual.sha256}`
      )
      continue
    }
    if (typeof entry.bytes === 'number' && actual.bytes !== entry.bytes) {
      failures.push(
        `Byte size mismatch for ${entry.file}: expected ${entry.bytes}, actual ${actual.bytes}`
      )
      continue
    }
    verified.push({ file: entry.file, sha256: actual.sha256, bytes: actual.bytes })
  }

  for (const required of requiredArtifactNames) {
    const name = basename(required)
    if (!listed.has(name) && !listed.has(required)) {
      failures.push(`Required release artifact "${name}" is absent from SHA-256 manifest`)
    }
  }

  return {
    ok: failures.length === 0,
    manifestPath,
    verifiedCount: verified.length,
    verified,
    failures
  }
}

export function detectArtifactPlatform(artifactPath) {
  const lower = extname(artifactPath).toLowerCase()
  if (lower === '.dmg' || lower === '.app' || lower === '.pkg') {
    return 'macos'
  }
  if (lower === '.exe' || lower === '.msi' || lower === '.msix' || lower === '.dll') {
    return 'windows'
  }
  return null
}

/** Verify macOS Gatekeeper assessment (`spctl --assess`), codesign integrity, and notarization staple. */
export function verifyMacosReleaseArtifact(
  artifactPath,
  { requireNotarization = true, runCommand = defaultRunCommand } = {}
) {
  const ext = extname(artifactPath).toLowerCase()
  const failures = []
  const spctlArgs =
    ext === '.dmg'
      ? [
          '--assess',
          '--type',
          'open',
          '--context',
          'context:primary-signature',
          '--verbose=4',
          artifactPath
        ]
      : ext === '.pkg'
        ? ['--assess', '--type', 'install', '--verbose=4', artifactPath]
        : ['--assess', '--type', 'execute', '--verbose=4', artifactPath]

  const spctl = runCommand('spctl', spctlArgs)
  const spctlOut = `${spctl.stdout}\n${spctl.stderr}`.trim()
  if (spctl.status !== 0 || !/\baccepted\b/i.test(spctlOut)) {
    failures.push(
      `spctl --assess failed for ${basename(artifactPath)}: ${spctlOut || `exit ${String(spctl.status)}`}`
    )
  }
  if (/adhoc|no usable signature|\brejected\b/i.test(spctlOut)) {
    failures.push(`spctl reported unsigned or ad-hoc signature for ${basename(artifactPath)}`)
  }
  if (requireNotarization && !/notarized developer id/i.test(spctlOut)) {
    failures.push(
      `spctl output for ${basename(artifactPath)} does not show "Notarized Developer ID": ${spctlOut}`
    )
  }

  if (ext === '.app') {
    const codesign = runCommand('codesign', [
      '--verify',
      '--deep',
      '--strict',
      '--verbose=2',
      artifactPath
    ])
    const csOut = `${codesign.stdout}\n${codesign.stderr}`.trim()
    if (codesign.status !== 0) {
      failures.push(
        `codesign --verify failed for ${basename(artifactPath)}: ${csOut || `exit ${String(codesign.status)}`}`
      )
    }
    if (/Signature=adhoc/i.test(csOut)) {
      failures.push(
        `Ad-hoc codesign signature is forbidden for release artifact ${basename(artifactPath)}`
      )
    }
  }

  let stapled = false
  if (requireNotarization) {
    const stapler = runCommand('xcrun', ['stapler', 'validate', artifactPath])
    const staplerOut = `${stapler.stdout}\n${stapler.stderr}`.trim()
    stapled = stapler.status === 0 && /validate action worked/i.test(staplerOut)
    if (!stapled) {
      failures.push(
        `xcrun stapler validate failed for ${basename(artifactPath)}: ${staplerOut || `exit ${String(stapler.status)}`}`
      )
    }
  }

  return {
    artifact: artifactPath,
    platform: 'macos',
    ok: failures.length === 0,
    notarizedStapleVerified: stapled,
    failures
  }
}

/** Verify Windows Authenticode trust chain (`signtool verify /pa /v`) and optional RFC 3161 timestamp. */
export function verifyWindowsReleaseArtifact(
  artifactPath,
  {
    requireTimestamp = true,
    expectedSigner = null,
    signtoolBin = 'signtool',
    runCommand = defaultRunCommand
  } = {}
) {
  const failures = []
  const result = runCommand(signtoolBin, ['verify', '/pa', '/v', artifactPath])
  const out = `${result.stdout}\n${result.stderr}`.trim()

  if (result.status !== 0 || !/successfully verified/i.test(out)) {
    failures.push(
      `signtool verify /pa failed for ${basename(artifactPath)}: ${out || `exit ${String(result.status)}`}`
    )
  }
  const timestamped = /signature is timestamped|timestamp verified/i.test(out)
  if (requireTimestamp && !timestamped) {
    failures.push(
      `Windows Authenticode signature for ${basename(artifactPath)} is missing a trusted timestamp`
    )
  }
  if (expectedSigner && !out.includes(expectedSigner)) {
    failures.push(
      `Windows signer output for ${basename(artifactPath)} does not match expected signer "${expectedSigner}"`
    )
  }

  return {
    artifact: artifactPath,
    platform: 'windows',
    ok: failures.length === 0,
    timestampVerified: timestamped,
    failures
  }
}

export function verifyReleaseArtifacts({
  artifacts = [],
  platform = 'auto',
  manifestPath = null,
  manifestBaseDir = null,
  requireNotarization = true,
  requireTimestamp = true,
  expectedSigner = null,
  runCommand = defaultRunCommand
} = {}) {
  const artifactResults = []
  for (const artifact of artifacts) {
    const resolvedPlatform = platform === 'auto' ? detectArtifactPlatform(artifact) : platform
    if (resolvedPlatform === 'macos') {
      artifactResults.push(
        verifyMacosReleaseArtifact(artifact, { requireNotarization, runCommand })
      )
    } else if (resolvedPlatform === 'windows') {
      artifactResults.push(
        verifyWindowsReleaseArtifact(artifact, { requireTimestamp, expectedSigner, runCommand })
      )
    } else {
      artifactResults.push({
        artifact,
        platform: 'unknown',
        ok: false,
        failures: [
          `Could not infer platform for artifact "${artifact}"; pass --platform macos|windows`
        ]
      })
    }
  }

  const manifestResult = manifestPath
    ? verifySha256Manifest(manifestPath, manifestBaseDir ?? resolve(manifestPath, '..'), artifacts)
    : null

  const allOk =
    artifactResults.every((entry) => entry.ok) && (manifestResult ? manifestResult.ok : true)

  return {
    ok: allOk,
    artifacts: artifactResults,
    manifest: manifestResult
  }
}

export function runSelfCheck() {
  const scratch = mkdtempSync(join(tmpdir(), 'orca-release-verify-'))
  try {
    const dmgPath = join(scratch, 'Orca-Clear-1.5.0-arm64.dmg')
    const exePath = join(scratch, 'Orca-Clear-Setup-1.5.0.exe')
    writeFileSync(dmgPath, 'synthetic-dmg-payload')
    writeFileSync(exePath, 'synthetic-exe-payload')

    const manifestPath = join(scratch, 'SHA256SUMS.txt')
    writeFileSync(
      manifestPath,
      generateSha256Manifest([dmgPath, exePath], { format: 'text' }),
      'utf8'
    )

    const stubRunner = (program, args) => {
      if (program === 'spctl') {
        return {
          status: 0,
          stdout: `${args.at(-1)}: accepted\nsource=Notarized Developer ID\n`,
          stderr: ''
        }
      }
      if (program === 'xcrun' && args[0] === 'stapler') {
        return { status: 0, stdout: 'The validate action worked!\n', stderr: '' }
      }
      if (program === 'signtool') {
        return {
          status: 0,
          stdout:
            'Successfully verified: Orca-Clear-Setup-1.5.0.exe\nThe signature is timestamped: 2026-12-13\nIssued to: Orca Open Source\n',
          stderr: ''
        }
      }
      return { status: 1, stdout: '', stderr: `unexpected command ${program}` }
    }

    const pass = verifyReleaseArtifacts({
      artifacts: [dmgPath, exePath],
      manifestPath,
      expectedSigner: 'Orca Open Source',
      runCommand: stubRunner
    })
    if (!pass.ok || pass.manifest?.verifiedCount !== 2) {
      throw new Error(`Expected synthetic release verification to pass: ${JSON.stringify(pass)}`)
    }

    // Tampering with an artifact must fail SHA-256 verification.
    writeFileSync(exePath, 'tampered-bytes')
    const tampered = verifySha256Manifest(manifestPath, scratch, [dmgPath, exePath])
    if (tampered.ok || tampered.failures.length === 0) {
      throw new Error('Expected tampered artifact to fail SHA-256 verification')
    }

    // Ad-hoc macOS signature must be rejected.
    const adhoc = verifyMacosReleaseArtifact(dmgPath, {
      runCommand: (program) =>
        program === 'spctl'
          ? {
              status: 0,
              stdout: 'accepted\nsource=no usable signature\nSignature=adhoc\n',
              stderr: ''
            }
          : { status: 65, stdout: '', stderr: 'CloudKit query failed' }
    })
    if (adhoc.ok) {
      throw new Error('Expected ad-hoc macOS artifact to fail verification')
    }

    // Path traversal inside manifest must be rejected.
    let traversalRejected = false
    try {
      parseSha256Manifest(`${'a'.repeat(64)} *../escape.dmg\n`, 'SHA256SUMS.txt')
    } catch {
      traversalRejected = true
    }
    if (!traversalRejected) {
      throw new Error('Expected path traversal entry in manifest to be rejected')
    }

    return {
      ok: true,
      checksVerified: [
        'macos-spctl-stapler',
        'windows-signtool-pa',
        'sha256-manifest',
        'tamper-detection',
        'path-traversal-guard'
      ]
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function parseCliArgs(argv) {
  const opts = {
    platform: 'auto',
    artifacts: [],
    manifestPath: null,
    generateManifest: null,
    requireNotarization: true,
    requireTimestamp: true,
    expectedSigner: null,
    json: false,
    selfCheck: false,
    help: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--platform') {
      opts.platform = argv[++i] ?? 'auto'
    } else if (arg === '--artifact') {
      opts.artifacts.push(argv[++i])
    } else if (arg === '--manifest') {
      opts.manifestPath = argv[++i] ?? null
    } else if (arg === '--generate-manifest') {
      opts.generateManifest = argv[++i] ?? 'text'
    } else if (arg === '--no-notarization') {
      opts.requireNotarization = false
    } else if (arg === '--no-timestamp') {
      opts.requireTimestamp = false
    } else if (arg === '--expected-signer') {
      opts.expectedSigner = argv[++i] ?? null
    } else if (arg === '--json') {
      opts.json = true
    } else if (arg === '--self-check') {
      opts.selfCheck = true
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  return opts
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv)
  if (
    opts.help ||
    (!opts.selfCheck && !opts.generateManifest && opts.artifacts.length === 0 && !opts.manifestPath)
  ) {
    console.log(
      [
        'Usage:',
        '  node config/scripts/desktop-distribution/verify-release-signatures.mjs --artifact <path> [--manifest <SHA256SUMS.txt|manifest.json>] [--platform macos|windows|auto] [--expected-signer <CN>] [--json]',
        '  node config/scripts/desktop-distribution/verify-release-signatures.mjs --generate-manifest text|json --artifact <path> [...]',
        '  node config/scripts/desktop-distribution/verify-release-signatures.mjs --self-check [--json]'
      ].join('\n')
    )
    return opts.help ? 0 : 1
  }
  if (opts.selfCheck) {
    const result = runSelfCheck()
    console.log(
      opts.json
        ? JSON.stringify(result, null, 2)
        : `Release signature verifier self-check passed (${result.checksVerified.length} checks).`
    )
    return 0
  }
  if (opts.generateManifest) {
    for (const file of opts.artifacts) {
      statSync(resolve(file))
    }
    process.stdout.write(
      generateSha256Manifest(opts.artifacts, {
        format: opts.generateManifest === 'json' ? 'json' : 'text',
        platform: opts.platform
      })
    )
    return 0
  }
  const result = verifyReleaseArtifacts({
    artifacts: opts.artifacts.map((a) => resolve(a)),
    platform: opts.platform,
    manifestPath: opts.manifestPath ? resolve(opts.manifestPath) : null,
    requireNotarization: opts.requireNotarization,
    requireTimestamp: opts.requireTimestamp,
    expectedSigner: opts.expectedSigner
  })
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    for (const item of result.artifacts) {
      console.log(`${item.ok ? 'PASS' : 'FAIL'} [${item.platform}] ${basename(item.artifact)}`)
      for (const failure of item.failures) {
        console.error(`  - ${failure}`)
      }
    }
    if (result.manifest) {
      console.log(
        `${result.manifest.ok ? 'PASS' : 'FAIL'} [sha256-manifest] ${result.manifest.verifiedCount} file(s) verified`
      )
      for (const failure of result.manifest.failures) {
        console.error(`  - ${failure}`)
      }
    }
  }
  return result.ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
