import * as React from 'react'
import { Check, Clock, Copy, Cpu, Folder, GitBranch, GitCommitHorizontal } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export type TechnicalMetaSignal = 'neutral' | 'pass' | 'attention' | 'block'

export type TechnicalMetaKind = 'commit' | 'branch' | 'duration' | 'signature' | 'workspace'

const BARE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PREFIXED_UUID_RE =
  /^([a-z][a-z0-9_-]*?)[-/]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const HEX_SHA_RE = /^[0-9a-f]{7,64}$/i
const COPY_RESET_MS = 1600

const SIGNAL_DOT_CLASSES: Record<Exclude<TechnicalMetaSignal, 'neutral'>, string> = {
  pass: 'bg-signal-pass',
  attention: 'bg-signal-attention',
  block: 'bg-signal-block'
}

export function isMachineUuid(value: string): boolean {
  const trimmed = value.trim()
  return BARE_UUID_RE.test(trimmed) || PREFIXED_UUID_RE.test(trimmed)
}

export function formatShortCommitSha(sha: string): string {
  const trimmed = sha.trim()
  return HEX_SHA_RE.test(trimmed) ? trimmed.slice(0, 7).toLowerCase() : trimmed
}

/** Condenses machine UUID refs (`task-<uuid>`) into compact `task/<7-char>` identifiers while keeping human names intact. */
export function formatConciseRef(raw: string): string {
  const cleaned = raw.trim().replace(/^refs\/(?:heads|remotes\/origin)\//, '')
  const prefixed = PREFIXED_UUID_RE.exec(cleaned)
  if (prefixed) {
    return `${prefixed[1]}/${prefixed[2].slice(0, 7).toLowerCase()}`
  }
  if (BARE_UUID_RE.test(cleaned)) {
    return cleaned.slice(0, 7).toLowerCase()
  }
  return cleaned
}

function pathBasename(value: string): string {
  const normalized = value.trim().replace(/[\\/]+$/, '')
  const parts = normalized.split(/[\\/]/)
  return parts.at(-1) || normalized
}

export function formatConciseWorkspaceLabel({
  displayName,
  branch,
  path,
  isFolder
}: {
  displayName?: string | null
  branch?: string | null
  path?: string | null
  isFolder?: boolean
}): string {
  const cleanName = displayName?.trim()
  if (isFolder) {
    if (cleanName && !isMachineUuid(cleanName)) {
      return cleanName
    }
    if (path?.trim()) {
      return formatConciseRef(pathBasename(path))
    }
    return cleanName ? formatConciseRef(cleanName) : ''
  }
  if (branch?.trim()) {
    return formatConciseRef(branch)
  }
  if (cleanName && !isMachineUuid(cleanName)) {
    return cleanName
  }
  if (path?.trim()) {
    return formatConciseRef(pathBasename(path))
  }
  return cleanName ? formatConciseRef(cleanName) : ''
}

export function formatGateDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0 ms'
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`
  }
  if (ms < 10_000) {
    return `${(ms / 1000).toFixed(2)} s`
  }
  if (ms < 60_000) {
    const roundedSeconds = Number((ms / 1000).toFixed(1))
    return roundedSeconds >= 60 ? '1m 0s' : `${roundedSeconds.toFixed(1)} s`
  }
  const totalSeconds = Math.round(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds}s`
}

export function formatMemberSignature({
  agent,
  model,
  access
}: {
  agent: string
  model?: string | null
  access?: string | null
}): string {
  return [agent, model, access]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(' · ')
}

function defaultIconForKind(kind: TechnicalMetaKind): React.ReactNode {
  switch (kind) {
    case 'commit':
      return <GitCommitHorizontal aria-hidden="true" className="size-3 shrink-0" />
    case 'branch':
      return <GitBranch aria-hidden="true" className="size-3 shrink-0" />
    case 'workspace':
      return <Folder aria-hidden="true" className="size-3 shrink-0" />
    case 'duration':
      return <Clock aria-hidden="true" className="size-3 shrink-0" />
    case 'signature':
      return <Cpu aria-hidden="true" className="size-3 shrink-0" />
  }
}

function defaultDisplayValue(
  kind: TechnicalMetaKind,
  value: string,
  durationMs: number | undefined
): string {
  if (kind === 'duration' && durationMs !== undefined) {
    return formatGateDuration(durationMs)
  }
  if (kind === 'commit') {
    return formatShortCommitSha(value)
  }
  if (kind === 'branch' || kind === 'workspace') {
    return formatConciseRef(value)
  }
  return value.trim()
}

export type TechnicalMetaChipProps = {
  kind?: TechnicalMetaKind
  value: string
  label?: string
  copyValue?: string
  detail?: string
  durationMs?: number
  signal?: TechnicalMetaSignal
  copyable?: boolean
  icon?: React.ReactNode | null
  ariaLabel?: string
  className?: string
}

export function TechnicalMetaChip({
  kind = 'branch',
  value,
  label,
  copyValue,
  detail,
  durationMs,
  signal = 'neutral',
  copyable,
  icon,
  ariaLabel,
  className
}: TechnicalMetaChipProps): React.JSX.Element {
  const t = useTranslate()
  const [copied, setCopied] = React.useState(false)
  const resetTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        clearTimeout(resetTimerRef.current)
      }
    }
  }, [])

  const isCopyable = copyable ?? (kind === 'commit' || kind === 'branch' || kind === 'workspace')
  const displayText = label ?? defaultDisplayValue(kind, value, durationMs)
  const fullCopyValue = copyValue ?? value
  const detailText = detail ?? fullCopyValue
  const leadingIcon = icon === undefined ? defaultIconForKind(kind) : icon
  const showTooltip = Boolean(detailText) && (isCopyable || detailText !== displayText)

  const handleCopy = () => {
    if (!isCopyable || !fullCopyValue) {
      return
    }
    const write = navigator.clipboard?.writeText(fullCopyValue)
    if (!write) {
      return
    }
    void write.then(
      () => {
        setCopied(true)
        if (resetTimerRef.current !== null) {
          clearTimeout(resetTimerRef.current)
        }
        resetTimerRef.current = setTimeout(() => {
          setCopied(false)
          resetTimerRef.current = null
        }, COPY_RESET_MS)
      },
      () => {
        setCopied(false)
      }
    )
  }

  const baseClasses = cn(
    'messenger-meta-chip group/meta inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md border border-border bg-muted/60 px-1.5 font-mono text-2xs leading-none tabular-nums',
    signal === 'neutral' ? 'text-muted-foreground' : 'text-foreground',
    isCopyable &&
      'cursor-pointer hover:border-foreground/20 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
    className
  )

  const content = (
    <>
      {signal !== 'neutral' && (
        <span
          aria-hidden="true"
          className={cn('size-1.5 shrink-0 rounded-full', SIGNAL_DOT_CLASSES[signal])}
        />
      )}
      {leadingIcon}
      <span className="min-w-0 truncate">{displayText}</span>
      {isCopyable && (
        <span aria-hidden="true" className="grid size-3 shrink-0 place-items-center">
          {copied ? (
            <Check className="size-3 text-signal-pass" />
          ) : (
            <Copy className="size-2.5 opacity-50 group-hover/meta:opacity-100" />
          )}
        </span>
      )}
    </>
  )

  const chip = isCopyable ? (
    <button
      type="button"
      data-slot="technical-meta-chip"
      data-meta-kind={kind}
      data-meta-signal={signal}
      data-meta-value={fullCopyValue}
      aria-label={
        ariaLabel ??
        `${detailText} (${copied ? t('messenger.copied', 'Copied') : t('common.copy', 'Copy')})`
      }
      onClick={handleCopy}
      className={baseClasses}
    >
      {content}
    </button>
  ) : (
    <span
      data-slot="technical-meta-chip"
      data-meta-kind={kind}
      data-meta-signal={signal}
      data-meta-value={fullCopyValue}
      aria-label={ariaLabel}
      className={baseClasses}
    >
      {content}
    </span>
  )

  if (!showTooltip) {
    return chip
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <span className="inline-flex max-w-80 items-center gap-1.5 font-mono text-2xs break-all">
          <span>{detailText}</span>
          {isCopyable && (
            <span className="shrink-0 opacity-75">
              · {copied ? t('messenger.copied', 'Copied') : t('common.copy', 'Copy')}
            </span>
          )}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}
