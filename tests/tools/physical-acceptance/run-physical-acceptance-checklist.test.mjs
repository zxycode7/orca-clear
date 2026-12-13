import { describe, expect, it } from 'vitest'
import {
  buildChecklistTemplate,
  computeLatencyPercentiles,
  evaluatePhysicalAcceptanceReport,
  formatChecklistMarkdown,
  runSelfCheck
} from './run-physical-acceptance-checklist.mjs'

describe('run-physical-acceptance-checklist', () => {
  it('computes exact nearest-rank latency percentiles and rejects negative/non-finite inputs', () => {
    const summary = computeLatencyPercentiles([
      10, 4, 12, 8, 6, 15, 11, 9, 7, 13, 5, 14, 10, 8, 9, 11, 12, 7, 6, 15
    ])
    expect(summary).toEqual({
      count: 20,
      minMs: 4,
      p50Ms: 9,
      p95Ms: 15,
      p99Ms: 15,
      maxMs: 15
    })
    expect(() => computeLatencyPercentiles([5, -1])).toThrow(RangeError)
    expect(() => computeLatencyPercentiles([Number.NaN])).toThrow(RangeError)
  })

  it('evaluates full pass, budget/IME/lid-close failures, and incomplete templates accurately', () => {
    const blank = buildChecklistTemplate({
      platform: 'darwin',
      arch: 'arm64',
      gitCommit: 'abc123def456'
    })
    const incomplete = evaluatePhysicalAcceptanceReport(blank)
    expect(incomplete.verdict).toBe('incomplete')
    expect(incomplete.counts).toEqual({ passed: 0, failed: 0, pending: 3 })

    const passedReport = buildChecklistTemplate({
      platform: 'win32',
      arch: 'x64',
      gitCommit: 'abc123def456'
    })
    passedReport.checks.physicalInputLatency = {
      ...passedReport.checks.physicalInputLatency,
      completed: true,
      inputSamplesMs: Array.from({ length: 25 }, (_, i) => 5 + (i % 10)),
      hotSwitchSamplesMs: [12, 16, 19, 22, 27, 30],
      scrollDriftPx: 0
    }
    passedReport.checks.nativeImeCandidateWindow = {
      ...passedReport.checks.nativeImeCandidateWindow,
      completed: true,
      candidateConfirmationsTested: 15,
      prematureSends: 0,
      garbledOrDroppedChars: 0
    }
    passedReport.checks.lidCloseAlwaysOnHost = {
      ...passedReport.checks.lidCloseAlwaysOnHost,
      completed: true,
      hostPlatform: 'win32',
      hostServiceManager: 'windows-service',
      hostWindowlessConfirmed: true,
      sleepDurationSec: 180,
      batonHandoffsCompletedWhileAsleep: 3,
      deliveryCompletedBeforeWake: true,
      timelineCatchupExact: true,
      duplicateOrConflictRecords: 0
    }

    const passed = evaluatePhysicalAcceptanceReport(passedReport)
    expect(passed.verdict).toBe('passed')
    expect(passed.counts).toEqual({ passed: 3, failed: 0, pending: 0 })
    const md = formatChecklistMarkdown(passed)
    expect(md).toContain('add-project-task-chats#1.4')
    expect(md).toContain('add-project-task-chats#5.7')
    expect(md).toContain('add-project-task-chats#8.3')

    // Breach every scenario and verify exact failure reasons.
    const failedReport = structuredClone(passedReport)
    failedReport.checks.physicalInputLatency.scrollDriftPx = 4
    failedReport.checks.nativeImeCandidateWindow.prematureSends = 2
    failedReport.checks.lidCloseAlwaysOnHost.hostWindowlessConfirmed = false
    const failed = evaluatePhysicalAcceptanceReport(failedReport)
    expect(failed.verdict).toBe('failed')
    expect(failed.counts.failed).toBe(3)
    expect(failed.checks[0].failures.join(' ')).toContain('scrollDriftPx')
    expect(failed.checks[1].failures.join(' ')).toContain('prematureSends')
    expect(failed.checks[2].failures.join(' ')).toContain('hostWindowlessConfirmed')
  })

  it('passes its built-in self-check', () => {
    expect(runSelfCheck().ok).toBe(true)
  })
})
