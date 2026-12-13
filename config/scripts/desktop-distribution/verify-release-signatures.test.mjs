import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  generateSha256Manifest,
  parseSha256Manifest,
  runSelfCheck,
  verifyMacosReleaseArtifact,
  verifyReleaseArtifacts,
  verifySha256Manifest,
  verifyWindowsReleaseArtifact
} from './verify-release-signatures.mjs'

const tempDirs = []

function makeScratchDir() {
  const dir = mkdtempSync(join(tmpdir(), 'orca-sig-verify-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('verify-release-signatures', () => {
  it('verifies text and JSON SHA-256 manifests and detects tampering, missing entries, and path traversal', () => {
    const dir = makeScratchDir()
    const dmg = join(dir, 'Orca-Clear-arm64.dmg')
    const exe = join(dir, 'Orca-Clear-Setup.exe')
    writeFileSync(dmg, 'dmg-binary-bytes')
    writeFileSync(exe, 'exe-binary-bytes')

    const textManifest = join(dir, 'SHA256SUMS.txt')
    writeFileSync(textManifest, generateSha256Manifest([dmg, exe], { format: 'text' }), 'utf8')
    expect(verifySha256Manifest(textManifest, dir, [dmg, exe])).toMatchObject({
      ok: true,
      verifiedCount: 2,
      failures: []
    })

    const jsonManifest = join(dir, 'release-manifest.json')
    writeFileSync(
      jsonManifest,
      generateSha256Manifest([dmg], { format: 'json', platform: 'macos' }),
      'utf8'
    )
    const missingRequired = verifySha256Manifest(jsonManifest, dir, [dmg, exe])
    expect(missingRequired.ok).toBe(false)
    expect(missingRequired.failures[0]).toContain('Orca-Clear-Setup.exe')

    // Tamper payload -> digest mismatch
    writeFileSync(dmg, 'modified-bytes')
    const tampered = verifySha256Manifest(textManifest, dir, [dmg, exe])
    expect(tampered.ok).toBe(false)
    expect(tampered.failures[0]).toContain('SHA-256 mismatch')

    // Security boundaries: reject traversal, absolute paths, and duplicates.
    const validHex = 'a'.repeat(64)
    expect(() => parseSha256Manifest(`${validHex} *../evil.dmg\n`)).toThrow(/traversal/i)
    expect(() => parseSha256Manifest(`${validHex} */etc/passwd\n`)).toThrow(/relative path/i)
    expect(() => parseSha256Manifest(`${validHex} *C:\\evil.exe\n`)).toThrow(/relative path/i)
    expect(() => parseSha256Manifest(`${validHex} *a.dmg\n${validHex} *a.dmg\n`)).toThrow(
      /Duplicate/i
    )
  })

  it('enforces macOS spctl Developer ID + stapler validation and rejects ad-hoc bundles', () => {
    const okApp = verifyMacosReleaseArtifact('/dist/Orca Clear.app', {
      runCommand: (program) => {
        if (program === 'spctl') {
          return {
            status: 0,
            stdout: '/dist/Orca Clear.app: accepted\nsource=Notarized Developer ID\n',
            stderr: ''
          }
        }
        if (program === 'codesign') {
          return {
            status: 0,
            stdout: 'valid on disk\nsatisfies its Designated Requirement\n',
            stderr: ''
          }
        }
        return { status: 0, stdout: 'The validate action worked!\n', stderr: '' }
      }
    })
    expect(okApp).toMatchObject({ ok: true, notarizedStapleVerified: true, failures: [] })

    const adhocDmg = verifyMacosReleaseArtifact('/dist/Orca-Clear.dmg', {
      runCommand: (program) =>
        program === 'spctl'
          ? {
              status: 3,
              stdout: '',
              stderr:
                '/dist/Orca-Clear.dmg: rejected\nsource=no usable signature\nSignature=adhoc\n'
            }
          : { status: 65, stdout: '', stderr: 'CloudKit query failed' }
    })
    expect(adhocDmg.ok).toBe(false)
    expect(adhocDmg.failures.length).toBeGreaterThanOrEqual(2)
  })

  it('enforces Windows signtool verify /pa, RFC 3161 timestamp, and optional signer CN', () => {
    const validExe = verifyWindowsReleaseArtifact('C:\\dist\\Orca-Clear-Setup.exe', {
      expectedSigner: 'Orca Open Source',
      runCommand: () => ({
        status: 0,
        stdout:
          'Successfully verified: Orca-Clear-Setup.exe\nThe signature is timestamped: 2026-12-13\nIssued to: Orca Open Source\n',
        stderr: ''
      })
    })
    expect(validExe).toMatchObject({ ok: true, timestampVerified: true, failures: [] })

    const missingTimestamp = verifyWindowsReleaseArtifact('C:\\dist\\Orca-Clear-Setup.exe', {
      requireTimestamp: true,
      runCommand: () => ({
        status: 0,
        stdout: 'Successfully verified: Orca-Clear-Setup.exe\nIssued to: Orca Open Source\n',
        stderr: ''
      })
    })
    expect(missingTimestamp.ok).toBe(false)
    expect(missingTimestamp.failures[0]).toContain('missing a trusted timestamp')

    const combined = verifyReleaseArtifacts({
      artifacts: ['/dist/Orca-Clear.dmg', 'C:\\dist\\Orca-Clear-Setup.exe'],
      runCommand: (program) => {
        if (program === 'spctl') {
          return { status: 0, stdout: 'accepted\nsource=Notarized Developer ID\n', stderr: '' }
        }
        if (program === 'xcrun') {
          return { status: 0, stdout: 'The validate action worked!\n', stderr: '' }
        }
        return {
          status: 0,
          stdout: 'Successfully verified: Orca-Clear-Setup.exe\nTimestamp Verified\n',
          stderr: ''
        }
      }
    })
    expect(combined.ok).toBe(true)
    expect(combined.artifacts).toHaveLength(2)
  })

  it('passes its built-in self-check', () => {
    expect(runSelfCheck().ok).toBe(true)
  })
})
