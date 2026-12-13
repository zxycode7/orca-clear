import { describe, expect, it } from 'vitest'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import {
  ANSI_INTRODUCER_PATTERN,
  stripAnsiEscapeSequences
} from '../../shared/terminal/protocol/escape/ansi-escape-sequences'
import {
  formatDiagnosticError,
  formatStatusDot,
  formatTechnicalTable,
  writeDiagnosticError,
  writeJsonPayload
} from './technical-terminal-format'

function createBufferStream(isTTY?: boolean) {
  const chunks: string[] = []
  return {
    isTTY,
    chunks,
    write(chunk: string) {
      chunks.push(chunk)
      return true
    },
    text() {
      return chunks.join('')
    }
  }
}

describe('formatTechnicalTable', () => {
  const columns = [
    { key: 'gate', label: 'GATE' },
    { key: 'status', label: 'STATUS' },
    { key: 'duration', label: 'DURATION', align: 'right' as const, muted: true }
  ] as const

  const rows = [
    { gate: 'tc:node', status: { status: 'pass' as const, text: 'passed' }, duration: '142 ms' },
    { gate: 'vitest', status: { status: 'fail' as const, text: 'failed' }, duration: '1240 ms' },
    { gate: 'oxlint', status: { status: 'pending' as const, text: 'queued' }, duration: null }
  ]

  it('aligns monospace columns with status dots and zero trailing spaces', () => {
    const plain = formatTechnicalTable(columns, rows, { isTTY: false })
    expect(ANSI_INTRODUCER_PATTERN.test(plain)).toBe(false)
    expect(plain).toBe(
      [
        'GATE     STATUS    DURATION',
        'tc:node  ● passed    142 ms',
        'vitest   ✕ failed   1240 ms',
        'oxlint   ○ queued         —'
      ].join('\n')
    )
    for (const line of plain.split('\n')) {
      expect(line.endsWith(' ')).toBe(false)
    }
  })

  it('emits muted metadata and colored status dots in TTY mode without breaking alignment', () => {
    const tty = formatTechnicalTable(columns, rows, { isTTY: true, noColor: false })
    expect(ANSI_INTRODUCER_PATTERN.test(tty)).toBe(true)
    expect(stripAnsiEscapeSequences(tty)).toBe(
      formatTechnicalTable(columns, rows, { isTTY: false })
    )
  })

  it('automatically strips ANSI codes when NO_COLOR is set or stdout is not a TTY', () => {
    const preColoredRows = [
      {
        gate: '\u001b[36mtc:node\u001b[0m',
        status: '\u001b[32m● passed\u001b[0m',
        duration: '12 ms'
      }
    ]

    const nonTty = formatTechnicalTable(columns, preColoredRows, { isTTY: false })
    expect(ANSI_INTRODUCER_PATTERN.test(nonTty)).toBe(false)
    expect(nonTty).toContain('tc:node  ● passed')

    const explicitNoColor = formatTechnicalTable(columns, preColoredRows, {
      isTTY: true,
      noColor: true
    })
    expect(ANSI_INTRODUCER_PATTERN.test(explicitNoColor)).toBe(false)

    const previousNoColor = process.env.NO_COLOR
    try {
      process.env.NO_COLOR = '1'
      const envNoColor = formatTechnicalTable(columns, preColoredRows, { isTTY: true })
      expect(ANSI_INTRODUCER_PATTERN.test(envNoColor)).toBe(false)
    } finally {
      if (previousNoColor === undefined) {
        delete process.env.NO_COLOR
      } else {
        process.env.NO_COLOR = previousNoColor
      }
    }
  })

  it('accounts for double-width CJK characters and collapses embedded line breaks', () => {
    const table = formatTechnicalTable(
      [
        { key: 'name', label: 'NAME' },
        { key: 'state', label: 'STATE' }
      ],
      [
        { name: '门禁', state: 'pass' },
        { name: 'lint\nforged', state: 'ok' }
      ],
      { isTTY: false }
    )
    expect(table).toBe(['NAME         STATE', '门禁         pass', 'lint forged  ok'].join('\n'))
  })

  it('renders single-character status dots cleanly with or without ANSI', () => {
    expect(formatStatusDot('pass', 'ready', { isTTY: false })).toBe('● ready')
    expect(formatStatusDot('pending', 'idle', { isTTY: false })).toBe('○ idle')
    expect(formatStatusDot('fail', 'blocked', { isTTY: false })).toBe('✕ blocked')
    const colored = formatStatusDot('pass', 'ready', { isTTY: true, noColor: false })
    expect(ANSI_INTRODUCER_PATTERN.test(colored)).toBe(true)
    expect(stripAnsiEscapeSequences(colored)).toBe('● ready')
  })
})

describe('formatDiagnosticError', () => {
  it('renders Cargo-style error[E_CODE] with indented detail and hint lines without stack leaks', () => {
    const err = new OrcaDiagnosticError('E_GATE_FAILED', 'Typecheck failed with exit code 2.', {
      remediation: 'Run `pnpm tc:node` and fix reported type errors.',
      details: { command: 'pnpm tc:node', exitCode: 2 }
    })

    const plain = formatDiagnosticError(err, { isTTY: false })
    expect(ANSI_INTRODUCER_PATTERN.test(plain)).toBe(false)
    expect(plain).toBe(
      [
        'error[E_GATE_FAILED]: Typecheck failed with exit code 2.',
        '  detail: command=pnpm tc:node, exitCode=2',
        '  hint: Run `pnpm tc:node` and fix reported type errors.'
      ].join('\n')
    )

    const colored = formatDiagnosticError(err, { isTTY: true, noColor: false })
    expect(ANSI_INTRODUCER_PATTERN.test(colored)).toBe(true)
    expect(stripAnsiEscapeSequences(colored)).toBe(plain)
  })

  it('respects NO_COLOR when formatting diagnostic errors for TTY stderr', () => {
    const previousNoColor = process.env.NO_COLOR
    try {
      process.env.NO_COLOR = '1'
      const output = formatDiagnosticError(
        {
          code: 'E_HOST_OFFLINE',
          message: 'Host build-01 is offline.',
          remediation: 'Run `orca host reconnect build-01`.'
        },
        { isTTY: true }
      )
      expect(ANSI_INTRODUCER_PATTERN.test(output)).toBe(false)
      expect(output).toBe(
        [
          'error[E_HOST_OFFLINE]: Host build-01 is offline.',
          '  hint: Run `orca host reconnect build-01`.'
        ].join('\n')
      )
    } finally {
      if (previousNoColor === undefined) {
        delete process.env.NO_COLOR
      } else {
        process.env.NO_COLOR = previousNoColor
      }
    }
  })
})

describe('writeJsonPayload & stdout/stderr separation', () => {
  it('writes exactly one valid JSON document to stdout while diagnostics stay on stderr', () => {
    const stdout = createBufferStream(false)
    const stderr = createBufferStream(true)

    const payload = {
      ok: false,
      error: {
        code: 'E_GATE_FAILED' as const,
        message: 'Lint gate failed.',
        remediation: 'Run `pnpm exec oxlint` to inspect diagnostics.'
      }
    }

    writeJsonPayload(payload, stdout)
    writeDiagnosticError(payload.error, stderr, { noColor: true })

    expect(stdout.chunks).toHaveLength(1)
    expect(stdout.text().endsWith('\n')).toBe(true)
    expect(ANSI_INTRODUCER_PATTERN.test(stdout.text())).toBe(false)
    expect(JSON.parse(stdout.text())).toEqual(payload)

    expect(stderr.text()).toBe(
      'error[E_GATE_FAILED]: Lint gate failed.\n  hint: Run `pnpm exec oxlint` to inspect diagnostics.\n'
    )
  })

  it('refuses to pollute stdout when payload cannot serialize to valid JSON', () => {
    const stdout = createBufferStream(false)
    expect(() => writeJsonPayload(undefined, stdout)).toThrow(TypeError)
    expect(stdout.chunks).toHaveLength(0)
  })
})
