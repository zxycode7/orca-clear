#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { arch, platform, release } from 'node:os'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const SCHEMA_VERSION = 'orca-physical-acceptance-v1'

export const ACCEPTANCE_BUDGETS = Object.freeze({
  inputLatencyP95Ms: 16,
  hotSwitchP95Ms: 35,
  maxScrollDriftPx: 0,
  minInputSampleCount: 20,
  minBurstPtyCount: 25,
  minImeConfirmations: 10,
  minLidCloseBatonHandoffs: 2
})

const VALID_SERVICE_MANAGERS = new Set([
  'launchd',
  'systemd',
  'windows-task-scheduler',
  'windows-service'
])

function round2(value) {
  return Math.round(value * 100) / 100
}

/** Nearest-rank percentile summary over finite non-negative millisecond samples. */
export function computeLatencyPercentiles(samplesMs) {
  if (!Array.isArray(samplesMs) || samplesMs.length === 0) {
    return null
  }
  const sorted = []
  for (const sample of samplesMs) {
    if (typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0) {
      throw new RangeError(
        `Latency sample must be a finite non-negative number, got ${String(sample)}`
      )
    }
    sorted.push(sample)
  }
  sorted.sort((a, b) => a - b)
  const pick = (percentile) => {
    const rank = Math.ceil((percentile / 100) * sorted.length)
    const index = Math.min(sorted.length - 1, Math.max(0, rank - 1))
    return round2(sorted[index])
  }
  return {
    count: sorted.length,
    minMs: round2(sorted[0]),
    p50Ms: pick(50),
    p95Ms: pick(95),
    p99Ms: pick(99),
    maxMs: round2(sorted.at(-1))
  }
}

function detectGitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return 'unknown'
  }
}

function defaultServiceManagerForPlatform(targetPlatform) {
  if (targetPlatform === 'darwin') {
    return 'launchd'
  }
  if (targetPlatform === 'win32') {
    return 'windows-task-scheduler'
  }
  return 'systemd'
}

export function buildChecklistTemplate(overrides = {}) {
  const hostPlatform = overrides.platform ?? platform()
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: overrides.generatedAt ?? new Date().toISOString(),
    environment: {
      platform: hostPlatform,
      arch: overrides.arch ?? arch(),
      osRelease: overrides.osRelease ?? release(),
      nodeVersion: overrides.nodeVersion ?? process.version,
      gitCommit: overrides.gitCommit ?? detectGitCommit(),
      machineModel: overrides.machineModel ?? '',
      displayRefreshHz: overrides.displayRefreshHz ?? 60,
      serveServiceManager:
        overrides.serveServiceManager ?? defaultServiceManagerForPlatform(hostPlatform)
    },
    checks: {
      physicalInputLatency: {
        openspecRef: 'add-project-task-chats#1.4',
        title: 'Physical display keypress-to-frame latency & hot room switch under 25 PTY burst',
        completed: false,
        burstPtyCount: 25,
        measurementMethod: 'physical-display-capture',
        inputSamplesMs: [],
        hotSwitchSamplesMs: [],
        scrollDriftPx: 0,
        notes: ''
      },
      nativeImeCandidateWindow: {
        openspecRef: 'add-project-task-chats#8.3',
        title: 'Native OS IME candidate window confirmation under 25 PTY burst',
        completed: false,
        imeEngine: hostPlatform === 'win32' ? 'windows-microsoft-pinyin' : 'macos-pinyin',
        burstPtyCount: 25,
        candidateConfirmationsTested: 0,
        prematureSends: 0,
        garbledOrDroppedChars: 0,
        samplePhrases: ['多智能体协作验收', '项目任务群交付'],
        notes: ''
      },
      lidCloseAlwaysOnHost: {
        openspecRef: 'add-project-task-chats#5.7',
        title: 'Real laptop lid-close sleep with independent always-on serve host continuity',
        completed: false,
        clientPlatform: hostPlatform,
        hostPlatform: hostPlatform,
        hostServiceManager: defaultServiceManagerForPlatform(hostPlatform),
        hostWindowlessConfirmed: true,
        sleepDurationSec: 0,
        batonHandoffsCompletedWhileAsleep: 0,
        deliveryCompletedBeforeWake: false,
        timelineCatchupExact: false,
        duplicateOrConflictRecords: 0,
        notes: ''
      }
    }
  }
}

function evaluatePhysicalInputLatency(check) {
  const ref = check?.openspecRef ?? 'add-project-task-chats#1.4'
  if (!check || check.completed !== true) {
    return {
      id: 'physicalInputLatency',
      openspecRef: ref,
      status: 'pending',
      failures: ['Check not marked completed'],
      metrics: null
    }
  }
  const failures = []
  let inputPercentiles = null
  let hotSwitchPercentiles = null
  try {
    inputPercentiles = computeLatencyPercentiles(check.inputSamplesMs)
  } catch (error) {
    failures.push(`Invalid inputSamplesMs: ${error.message}`)
  }
  try {
    hotSwitchPercentiles = computeLatencyPercentiles(check.hotSwitchSamplesMs)
  } catch (error) {
    failures.push(`Invalid hotSwitchSamplesMs: ${error.message}`)
  }
  if ((check.burstPtyCount ?? 0) < ACCEPTANCE_BUDGETS.minBurstPtyCount) {
    failures.push(
      `burstPtyCount ${String(check.burstPtyCount)} is below required ${ACCEPTANCE_BUDGETS.minBurstPtyCount}`
    )
  }
  if (!inputPercentiles || inputPercentiles.count < ACCEPTANCE_BUDGETS.minInputSampleCount) {
    failures.push(`inputSamplesMs needs at least ${ACCEPTANCE_BUDGETS.minInputSampleCount} samples`)
  } else if (inputPercentiles.p95Ms >= ACCEPTANCE_BUDGETS.inputLatencyP95Ms) {
    failures.push(
      `Input latency P95 ${inputPercentiles.p95Ms}ms exceeds < ${ACCEPTANCE_BUDGETS.inputLatencyP95Ms}ms budget`
    )
  }
  if (!hotSwitchPercentiles) {
    failures.push('hotSwitchSamplesMs is required')
  } else if (hotSwitchPercentiles.p95Ms >= ACCEPTANCE_BUDGETS.hotSwitchP95Ms) {
    failures.push(
      `Hot room switch P95 ${hotSwitchPercentiles.p95Ms}ms exceeds < ${ACCEPTANCE_BUDGETS.hotSwitchP95Ms}ms budget`
    )
  }
  if (
    typeof check.scrollDriftPx !== 'number' ||
    Math.abs(check.scrollDriftPx) > ACCEPTANCE_BUDGETS.maxScrollDriftPx
  ) {
    failures.push(`scrollDriftPx ${String(check.scrollDriftPx)} must be 0px`)
  }
  return {
    id: 'physicalInputLatency',
    openspecRef: ref,
    status: failures.length === 0 ? 'pass' : 'fail',
    failures,
    metrics: {
      burstPtyCount: check.burstPtyCount ?? 0,
      inputPercentiles,
      hotSwitchPercentiles,
      scrollDriftPx: check.scrollDriftPx ?? null
    }
  }
}

function evaluateNativeImeCandidateWindow(check) {
  const ref = check?.openspecRef ?? 'add-project-task-chats#8.3'
  if (!check || check.completed !== true) {
    return {
      id: 'nativeImeCandidateWindow',
      openspecRef: ref,
      status: 'pending',
      failures: ['Check not marked completed'],
      metrics: null
    }
  }
  const failures = []
  if (!check.imeEngine || typeof check.imeEngine !== 'string') {
    failures.push('imeEngine must identify the native OS input method')
  }
  if ((check.burstPtyCount ?? 0) < ACCEPTANCE_BUDGETS.minBurstPtyCount) {
    failures.push(
      `burstPtyCount ${String(check.burstPtyCount)} is below required ${ACCEPTANCE_BUDGETS.minBurstPtyCount}`
    )
  }
  if ((check.candidateConfirmationsTested ?? 0) < ACCEPTANCE_BUDGETS.minImeConfirmations) {
    failures.push(
      `candidateConfirmationsTested must be >= ${ACCEPTANCE_BUDGETS.minImeConfirmations}`
    )
  }
  if (check.prematureSends !== 0) {
    failures.push(`prematureSends must be 0, observed ${String(check.prematureSends)}`)
  }
  if (check.garbledOrDroppedChars !== 0) {
    failures.push(
      `garbledOrDroppedChars must be 0, observed ${String(check.garbledOrDroppedChars)}`
    )
  }
  return {
    id: 'nativeImeCandidateWindow',
    openspecRef: ref,
    status: failures.length === 0 ? 'pass' : 'fail',
    failures,
    metrics: {
      imeEngine: check.imeEngine ?? null,
      burstPtyCount: check.burstPtyCount ?? 0,
      candidateConfirmationsTested: check.candidateConfirmationsTested ?? 0,
      prematureSends: check.prematureSends ?? null,
      garbledOrDroppedChars: check.garbledOrDroppedChars ?? null
    }
  }
}

function evaluateLidCloseAlwaysOnHost(check) {
  const ref = check?.openspecRef ?? 'add-project-task-chats#5.7'
  if (!check || check.completed !== true) {
    return {
      id: 'lidCloseAlwaysOnHost',
      openspecRef: ref,
      status: 'pending',
      failures: ['Check not marked completed'],
      metrics: null
    }
  }
  const failures = []
  if (!VALID_SERVICE_MANAGERS.has(check.hostServiceManager)) {
    failures.push(
      `hostServiceManager "${String(check.hostServiceManager)}" is not a supported native service manager`
    )
  }
  if ((check.sleepDurationSec ?? 0) < 30) {
    failures.push('sleepDurationSec must be at least 30 seconds of real lid-close sleep')
  }
  if (
    (check.batonHandoffsCompletedWhileAsleep ?? 0) < ACCEPTANCE_BUDGETS.minLidCloseBatonHandoffs
  ) {
    failures.push(
      `batonHandoffsCompletedWhileAsleep must be >= ${ACCEPTANCE_BUDGETS.minLidCloseBatonHandoffs}`
    )
  }
  if (check.deliveryCompletedBeforeWake !== true) {
    failures.push('deliveryCompletedBeforeWake must be true')
  }
  if (check.timelineCatchupExact !== true) {
    failures.push('timelineCatchupExact must be true')
  }
  if (check.duplicateOrConflictRecords !== 0) {
    failures.push(
      `duplicateOrConflictRecords must be 0, observed ${String(check.duplicateOrConflictRecords)}`
    )
  }
  if (check.hostPlatform === 'win32' && check.hostWindowlessConfirmed !== true) {
    failures.push(
      'Windows always-on host must confirm zero console window flash (hostWindowlessConfirmed=true)'
    )
  }
  return {
    id: 'lidCloseAlwaysOnHost',
    openspecRef: ref,
    status: failures.length === 0 ? 'pass' : 'fail',
    failures,
    metrics: {
      hostPlatform: check.hostPlatform ?? null,
      hostServiceManager: check.hostServiceManager ?? null,
      sleepDurationSec: check.sleepDurationSec ?? 0,
      batonHandoffsCompletedWhileAsleep: check.batonHandoffsCompletedWhileAsleep ?? 0,
      duplicateOrConflictRecords: check.duplicateOrConflictRecords ?? null
    }
  }
}

export function evaluatePhysicalAcceptanceReport(report) {
  if (!report || typeof report !== 'object') {
    throw new TypeError('Physical acceptance report must be a JSON object')
  }
  if (report.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `Unsupported schemaVersion "${String(report.schemaVersion)}", expected "${SCHEMA_VERSION}"`
    )
  }
  const checks = [
    evaluatePhysicalInputLatency(report.checks?.physicalInputLatency),
    evaluateNativeImeCandidateWindow(report.checks?.nativeImeCandidateWindow),
    evaluateLidCloseAlwaysOnHost(report.checks?.lidCloseAlwaysOnHost)
  ]
  const hasFail = checks.some((check) => check.status === 'fail')
  const hasPending = checks.some((check) => check.status === 'pending')
  const verdict = hasFail ? 'failed' : hasPending ? 'incomplete' : 'passed'
  return {
    schemaVersion: SCHEMA_VERSION,
    evaluatedAt: new Date().toISOString(),
    environment: report.environment ?? {},
    verdict,
    counts: {
      passed: checks.filter((c) => c.status === 'pass').length,
      failed: checks.filter((c) => c.status === 'fail').length,
      pending: checks.filter((c) => c.status === 'pending').length
    },
    checks
  }
}

export function formatChecklistMarkdown(evaluation) {
  const env = evaluation.environment ?? {}
  const lines = [
    '# Physical Acceptance Verification Report',
    '',
    `- **Verdict**: \`${evaluation.verdict}\` (${evaluation.counts.passed} passed, ${evaluation.counts.failed} failed, ${evaluation.counts.pending} pending)`,
    `- **Platform**: \`${env.platform ?? 'unknown'}-${env.arch ?? 'unknown'}\` (${env.osRelease ?? 'unknown'})`,
    `- **Git Commit**: \`${env.gitCommit ?? 'unknown'}\``,
    `- **Evaluated At**: \`${evaluation.evaluatedAt}\``,
    '',
    '| Check | OpenSpec Ref | Status | Summary |',
    '| :--- | :--- | :--- | :--- |'
  ]
  for (const check of evaluation.checks) {
    const summary =
      check.failures.length > 0
        ? check.failures.join('; ')
        : check.id === 'physicalInputLatency' && check.metrics?.inputPercentiles
          ? `input P95=${check.metrics.inputPercentiles.p95Ms}ms, switch P95=${check.metrics.hotSwitchPercentiles?.p95Ms}ms, drift=${check.metrics.scrollDriftPx}px`
          : check.id === 'nativeImeCandidateWindow'
            ? `${check.metrics?.imeEngine}, ${check.metrics?.candidateConfirmationsTested} confirmations, 0 premature sends`
            : `${check.metrics?.hostServiceManager}, ${check.metrics?.batonHandoffsCompletedWhileAsleep} handoffs during ${check.metrics?.sleepDurationSec}s sleep`
    lines.push(`| \`${check.id}\` | \`${check.openspecRef}\` | \`${check.status}\` | ${summary} |`)
  }
  lines.push('')
  return lines.join('\n')
}

export function runSelfCheck() {
  const template = buildChecklistTemplate({
    platform: 'darwin',
    arch: 'arm64',
    gitCommit: 'selfcheck000'
  })
  const pendingEval = evaluatePhysicalAcceptanceReport(template)
  if (pendingEval.verdict !== 'incomplete' || pendingEval.counts.pending !== 3) {
    throw new Error(`Expected blank template to evaluate as incomplete, got ${pendingEval.verdict}`)
  }

  const passing = buildChecklistTemplate({
    platform: 'win32',
    arch: 'x64',
    gitCommit: 'selfcheck001'
  })
  passing.checks.physicalInputLatency = {
    ...passing.checks.physicalInputLatency,
    completed: true,
    inputSamplesMs: Array.from({ length: 24 }, (_, i) => 6 + (i % 7)),
    hotSwitchSamplesMs: [14, 18, 21, 24, 29, 31],
    scrollDriftPx: 0
  }
  passing.checks.nativeImeCandidateWindow = {
    ...passing.checks.nativeImeCandidateWindow,
    completed: true,
    candidateConfirmationsTested: 12,
    prematureSends: 0,
    garbledOrDroppedChars: 0
  }
  passing.checks.lidCloseAlwaysOnHost = {
    ...passing.checks.lidCloseAlwaysOnHost,
    completed: true,
    hostPlatform: 'win32',
    hostServiceManager: 'windows-task-scheduler',
    hostWindowlessConfirmed: true,
    sleepDurationSec: 120,
    batonHandoffsCompletedWhileAsleep: 3,
    deliveryCompletedBeforeWake: true,
    timelineCatchupExact: true,
    duplicateOrConflictRecords: 0
  }
  const passEval = evaluatePhysicalAcceptanceReport(passing)
  if (passEval.verdict !== 'passed') {
    throw new Error(`Expected synthetic passing report to pass, got ${JSON.stringify(passEval)}`)
  }

  const failing = structuredClone(passing)
  failing.checks.physicalInputLatency.inputSamplesMs[22] = 24
  failing.checks.physicalInputLatency.inputSamplesMs[23] = 28
  failing.checks.nativeImeCandidateWindow.prematureSends = 1
  const failEval = evaluatePhysicalAcceptanceReport(failing)
  if (failEval.verdict !== 'failed' || failEval.counts.failed !== 2) {
    throw new Error(
      `Expected synthetic failing report to flag 2 failures, got ${JSON.stringify(failEval)}`
    )
  }

  return {
    ok: true,
    checkedScenarios: 3,
    markdownPreviewLines: formatChecklistMarkdown(passEval).split('\n').length
  }
}

function parseCliArgs(argv) {
  const opts = {
    initTemplate: false,
    verifyPath: null,
    outPath: null,
    markdownPath: null,
    strict: false,
    json: false,
    selfCheck: false,
    help: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--init-template') {
      opts.initTemplate = true
    } else if (arg === '--verify') {
      opts.verifyPath = argv[++i] ?? null
    } else if (arg === '--out') {
      opts.outPath = argv[++i] ?? null
    } else if (arg === '--markdown') {
      opts.markdownPath = argv[++i] ?? null
    } else if (arg === '--strict') {
      opts.strict = true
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

function writeTextFile(filePath, content) {
  const target = resolve(filePath)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content, 'utf8')
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv)
  if (opts.help || (!opts.initTemplate && !opts.verifyPath && !opts.selfCheck)) {
    console.log(
      [
        'Usage:',
        '  node tests/tools/physical-acceptance/run-physical-acceptance-checklist.mjs --init-template [--out <file.json>]',
        '  node tests/tools/physical-acceptance/run-physical-acceptance-checklist.mjs --verify <report.json> [--out <eval.json>] [--markdown <eval.md>] [--strict] [--json]',
        '  node tests/tools/physical-acceptance/run-physical-acceptance-checklist.mjs --self-check [--json]'
      ].join('\n')
    )
    return opts.help ? 0 : 1
  }
  if (opts.selfCheck) {
    const result = runSelfCheck()
    console.log(
      opts.json
        ? JSON.stringify(result, null, 2)
        : `Physical acceptance self-check passed (${result.checkedScenarios} scenarios).`
    )
    return 0
  }
  if (opts.initTemplate) {
    const template = buildChecklistTemplate()
    const serialized = `${JSON.stringify(template, null, 2)}\n`
    if (opts.outPath) {
      writeTextFile(opts.outPath, serialized)
      console.log(
        opts.json
          ? JSON.stringify({ ok: true, outPath: resolve(opts.outPath) })
          : `Wrote physical acceptance template to ${resolve(opts.outPath)}`
      )
    } else {
      console.log(serialized)
    }
    return 0
  }
  const raw = JSON.parse(readFileSync(resolve(opts.verifyPath), 'utf8'))
  const evaluation = evaluatePhysicalAcceptanceReport(raw)
  const markdown = formatChecklistMarkdown(evaluation)
  if (opts.outPath) {
    writeTextFile(opts.outPath, `${JSON.stringify(evaluation, null, 2)}\n`)
  }
  if (opts.markdownPath) {
    writeTextFile(opts.markdownPath, markdown)
  }
  console.log(opts.json ? JSON.stringify(evaluation, null, 2) : markdown)
  if (evaluation.verdict === 'failed' || (opts.strict && evaluation.verdict !== 'passed')) {
    return 1
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
