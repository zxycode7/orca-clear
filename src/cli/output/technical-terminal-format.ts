import {
  OrcaDiagnosticError,
  type OrcaDiagnosticPayload
} from '../../shared/errors/orca-diagnostic-error'
import { stripAnsiEscapeSequences } from '../../shared/terminal/protocol/escape/ansi-escape-sequences'
import { toSafeDisplayLine } from '../../shared/text/display-text-safety'

export const TECHNICAL_STATUS_DOTS = {
  pass: '●',
  attention: '●',
  pending: '○',
  fail: '✕'
} as const

export type TechnicalStatusDot = keyof typeof TECHNICAL_STATUS_DOTS

export type TerminalFormatOptions = {
  isTTY?: boolean
  noColor?: boolean
  columnGap?: number
}

export type TechnicalTableCellDescriptor = {
  text: string
  status?: TechnicalStatusDot
  muted?: boolean
}

export type TechnicalTableCellValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | TechnicalTableCellDescriptor

export type TechnicalTableColumn<TKey extends string = string> = {
  key: TKey
  label: string
  align?: 'left' | 'right'
  muted?: boolean
}

export type WritableTextStream = {
  write: (chunk: string) => unknown
}

export type WritableTerminalStream = WritableTextStream & {
  isTTY?: boolean
}

export type JsonPayloadWriteOptions = {
  pretty?: boolean
}

const ANSI_RESET = '\u001b[0m'
const ANSI_BOLD = '\u001b[1m'
const ANSI_DIM = '\u001b[2m'
const ANSI_RED = '\u001b[31m'
const ANSI_BOLD_RED = '\u001b[1;31m'
const ANSI_GREEN = '\u001b[32m'
const ANSI_YELLOW = '\u001b[33m'

const DEFAULT_COLUMN_GAP = 2
const COMBINING_MARK_PATTERN = /^\p{Mn}|\p{Me}$/u

function wrapAnsi(code: string, text: string, colorEnabled: boolean): string {
  if (!colorEnabled || !text) {
    return text
  }
  return `${code}${text}${ANSI_RESET}`
}

function isFullWidthCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    codePoint === 0x2329 ||
    codePoint === 0x232a ||
    (codePoint >= 0x2e80 && codePoint <= 0x303e) ||
    (codePoint >= 0x3040 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff01 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  )
}

function visualWidth(value: string): number {
  const plain = stripAnsiEscapeSequences(value)
  let width = 0
  for (const char of plain) {
    const codePoint = char.codePointAt(0)
    if (codePoint === undefined || COMBINING_MARK_PATTERN.test(char)) {
      continue
    }
    width += isFullWidthCodePoint(codePoint) ? 2 : 1
  }
  return width
}

function singleLineCellText(value: string, colorEnabled: boolean): string {
  const collapsed = value.replace(/[\r\n]+/g, ' ').trim()
  return colorEnabled ? collapsed : toSafeDisplayLine(stripAnsiEscapeSequences(collapsed))
}

function isCellDescriptor(value: TechnicalTableCellValue): value is TechnicalTableCellDescriptor {
  return typeof value === 'object' && value !== null && 'text' in value
}

function statusAnsiCode(status: TechnicalStatusDot): string {
  switch (status) {
    case 'pass':
      return ANSI_GREEN
    case 'attention':
      return ANSI_YELLOW
    case 'pending':
      return ANSI_DIM
    case 'fail':
      return ANSI_RED
  }
}

export function shouldUseTerminalColor(
  options: TerminalFormatOptions = {},
  defaultIsTTY = process.stdout.isTTY === true
): boolean {
  const isTTY = options.isTTY ?? defaultIsTTY
  const noColor =
    options.noColor !== undefined ? Boolean(options.noColor) : Boolean(process.env.NO_COLOR)
  return isTTY && !noColor
}

export function formatStatusDot(
  status: TechnicalStatusDot,
  label?: string,
  options: TerminalFormatOptions = {}
): string {
  const colorEnabled = shouldUseTerminalColor(options)
  const glyph = wrapAnsi(statusAnsiCode(status), TECHNICAL_STATUS_DOTS[status], colorEnabled)
  if (!label) {
    return glyph
  }
  const cleanLabel = singleLineCellText(label, colorEnabled)
  return cleanLabel ? `${glyph} ${cleanLabel}` : glyph
}

function renderTableCell(
  rawValue: TechnicalTableCellValue,
  columnMuted: boolean,
  colorEnabled: boolean
): string {
  if (rawValue === null || rawValue === undefined) {
    return wrapAnsi(ANSI_DIM, '—', colorEnabled)
  }
  if (isCellDescriptor(rawValue)) {
    const muted = rawValue.muted ?? columnMuted
    const text = singleLineCellText(rawValue.text, colorEnabled)
    const styledText = muted ? wrapAnsi(ANSI_DIM, text, colorEnabled) : text
    if (!rawValue.status) {
      return styledText
    }
    const dot = wrapAnsi(
      statusAnsiCode(rawValue.status),
      TECHNICAL_STATUS_DOTS[rawValue.status],
      colorEnabled
    )
    return styledText ? `${dot} ${styledText}` : dot
  }
  const text = singleLineCellText(String(rawValue), colorEnabled)
  return columnMuted ? wrapAnsi(ANSI_DIM, text, colorEnabled) : text
}

function padCell(
  rendered: string,
  width: number,
  align: 'left' | 'right',
  isLastColumn: boolean
): string {
  const padCount = Math.max(0, width - visualWidth(rendered))
  if (align === 'right') {
    return `${' '.repeat(padCount)}${rendered}`
  }
  return isLastColumn ? rendered : `${rendered}${' '.repeat(padCount)}`
}

export function formatTechnicalTable<TKey extends string>(
  columns: readonly TechnicalTableColumn<TKey>[],
  rows: readonly Partial<Record<TKey, TechnicalTableCellValue>>[],
  options: TerminalFormatOptions = {}
): string {
  if (columns.length === 0) {
    return ''
  }
  const colorEnabled = shouldUseTerminalColor(options, process.stdout.isTTY === true)
  const gapSize = Math.max(1, Math.floor(options.columnGap ?? DEFAULT_COLUMN_GAP))
  const separator = ' '.repeat(gapSize)

  const headerLabels = columns.map((column) => singleLineCellText(column.label, colorEnabled))
  const renderedRows = rows.map((row) =>
    columns.map((column) => renderTableCell(row[column.key], column.muted === true, colorEnabled))
  )

  const widths = columns.map((_column, columnIndex) => {
    let max = visualWidth(headerLabels[columnIndex] ?? '')
    for (const row of renderedRows) {
      max = Math.max(max, visualWidth(row[columnIndex] ?? ''))
    }
    return max
  })

  const headerLine = columns
    .map((column, index) => {
      const styledHeader = wrapAnsi(ANSI_DIM, headerLabels[index] ?? '', colorEnabled)
      return padCell(
        styledHeader,
        widths[index] ?? 0,
        column.align ?? 'left',
        index === columns.length - 1
      )
    })
    .join(separator)

  const bodyLines = renderedRows.map((row) =>
    columns
      .map((column, index) =>
        padCell(
          row[index] ?? '',
          widths[index] ?? 0,
          column.align ?? 'left',
          index === columns.length - 1
        )
      )
      .join(separator)
  )

  const lines = [headerLine, ...bodyLines]
  const output = lines.join('\n')
  return colorEnabled ? output : stripAnsiEscapeSequences(output)
}

function formatDiagnosticDetailsLine(
  details: OrcaDiagnosticPayload['details'],
  colorEnabled: boolean
): string | null {
  if (!details) {
    return null
  }
  const entries = Object.entries(details)
  if (entries.length === 0) {
    return null
  }
  const pairs = entries.map(
    ([key, value]) =>
      `${toSafeDisplayLine(stripAnsiEscapeSequences(key))}=${toSafeDisplayLine(stripAnsiEscapeSequences(String(value)))}`
  )
  const line = `  detail: ${pairs.join(', ')}`
  return wrapAnsi(ANSI_DIM, line, colorEnabled)
}

export function formatDiagnosticError(
  payloadOrError: OrcaDiagnosticPayload | OrcaDiagnosticError,
  options: TerminalFormatOptions = {}
): string {
  const payload =
    payloadOrError instanceof OrcaDiagnosticError ? payloadOrError.toPayload() : payloadOrError
  const colorEnabled = shouldUseTerminalColor(options, process.stderr.isTTY === true)
  const cleanMessage = toSafeDisplayLine(stripAnsiEscapeSequences(payload.message))
  const errorTag = wrapAnsi(ANSI_BOLD_RED, `error[${payload.code}]`, colorEnabled)
  const lines = [`${errorTag}: ${cleanMessage}`]

  const detailsLine = formatDiagnosticDetailsLine(payload.details, colorEnabled)
  if (detailsLine) {
    lines.push(detailsLine)
  }

  if (payload.remediation) {
    const cleanRemediation = toSafeDisplayLine(stripAnsiEscapeSequences(payload.remediation))
    if (cleanRemediation) {
      const hintTag = wrapAnsi(ANSI_BOLD, 'hint:', colorEnabled)
      lines.push(`  ${hintTag} ${cleanRemediation}`)
    }
  }

  const output = lines.join('\n')
  return colorEnabled ? output : stripAnsiEscapeSequences(output)
}

export function serializeJsonPayload(
  payload: unknown,
  options: JsonPayloadWriteOptions = {}
): string {
  const serialized = options.pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload)
  if (serialized === undefined) {
    throw new TypeError('JSON payload must serialize to a valid JSON value.')
  }
  return `${serialized}\n`
}

export function writeJsonPayload(
  payload: unknown,
  stream: WritableTextStream = process.stdout,
  options: JsonPayloadWriteOptions = {}
): string {
  const output = serializeJsonPayload(payload, options)
  stream.write(output)
  return output
}

export function writeDiagnosticError(
  payloadOrError: OrcaDiagnosticPayload | OrcaDiagnosticError,
  stream: WritableTerminalStream = process.stderr,
  options: TerminalFormatOptions = {}
): string {
  const formatted = formatDiagnosticError(payloadOrError, {
    ...options,
    isTTY: options.isTTY ?? stream.isTTY === true
  })
  stream.write(`${formatted}\n`)
  return formatted
}
