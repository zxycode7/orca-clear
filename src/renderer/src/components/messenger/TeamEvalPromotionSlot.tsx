import { useEffect, useMemo, useRef, useState } from 'react'
import { FileCode2, FileDiff, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { TechnicalMetaChip } from './TechnicalMetaChip'

const SPINNER_DEFER_MS = 200

export type TeamEvalPromotionPreview = {
  targetKind: 'project-rule' | 'eval-case'
  targetRelativePath: string
  isNewFile?: boolean
  proposedContentHash?: string
  unifiedDiff: string
  sourceSummary?: string
}

type DiffRow = {
  key: string
  kind: 'added' | 'removed' | 'meta' | 'context'
  text: string
}

const DIFF_ROW_CLASSES: Readonly<Record<DiffRow['kind'], string>> = {
  added: 'bg-[var(--diff-added-background)] text-[color:var(--diff-added)]',
  removed: 'bg-[var(--diff-removed-background)] text-[color:var(--diff-removed)]',
  meta: 'text-muted-foreground',
  context: 'text-foreground/85'
}

function parseUnifiedDiffRows(diff: string): DiffRow[] {
  const counts = new Map<string, number>()
  return diff
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((text) => {
      const kind: DiffRow['kind'] =
        text.startsWith('+++') || text.startsWith('---') || text.startsWith('@@')
          ? 'meta'
          : text.startsWith('+')
            ? 'added'
            : text.startsWith('-')
              ? 'removed'
              : 'context'
      const seen = (counts.get(text) ?? 0) + 1
      counts.set(text, seen)
      return { key: `${kind}:${seen}:${text}`, kind, text: text.length > 0 ? text : ' ' }
    })
}

function shortContentHash(hash: string): string {
  return hash.startsWith('sha256:') ? `sha256:${hash.slice(7, 19)}` : hash.slice(0, 12)
}

export type TeamEvalPromotionSlotProps = {
  preview?: TeamEvalPromotionPreview | null
  customSlot?: React.ReactNode
  onRequestRule?: () => void
  onRequestEvalCase?: () => void
  onConfirm?: (preview: TeamEvalPromotionPreview) => void | Promise<void>
  onDismiss?: () => void
}

export function TeamEvalPromotionSlot({
  preview,
  customSlot,
  onRequestRule,
  onRequestEvalCase,
  onConfirm,
  onDismiss
}: TeamEvalPromotionSlotProps): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const spinnerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (spinnerRef.current !== null) {
        clearTimeout(spinnerRef.current)
      }
    },
    []
  )

  const diffRows = useMemo(
    () => (preview ? parseUnifiedDiffRows(preview.unifiedDiff) : []),
    [preview]
  )

  const handleConfirm = async () => {
    if (!preview || !onConfirm || busy) {
      return
    }
    setBusy(true)
    setError(null)
    if (spinnerRef.current !== null) {
      clearTimeout(spinnerRef.current)
    }
    spinnerRef.current = setTimeout(() => setShowSpinner(true), SPINNER_DEFER_MS)
    try {
      await onConfirm(preview)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (spinnerRef.current !== null) {
        clearTimeout(spinnerRef.current)
        spinnerRef.current = null
      }
      setBusy(false)
      setShowSpinner(false)
    }
  }

  return (
    <section
      className="space-y-2"
      aria-label={t('teamEval.promote.heading', 'Promote to project rule or eval')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('teamEval.promote.heading', 'Promote to project rule or eval')}
        </h3>
        <TechnicalMetaChip
          kind="signature"
          signal="pass"
          copyable={false}
          icon={<ShieldCheck aria-hidden="true" className="size-3 shrink-0" />}
          value={t('teamEval.promote.noMemoryChip', 'Project file only · never Bot memory')}
        />
      </div>

      {customSlot ? (
        customSlot
      ) : preview ? (
        <div
          data-slot="team-eval-promotion-preview"
          data-target-kind={preview.targetKind}
          className="overflow-hidden rounded-xl border border-border bg-card shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {preview.targetKind === 'eval-case' ? (
                <FileCode2 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <FileDiff aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <TechnicalMetaChip
                kind="workspace"
                copyable
                icon={null}
                value={preview.targetRelativePath}
                label={preview.targetRelativePath}
                detail={preview.targetRelativePath}
              />
              <Badge variant="outline">
                {preview.targetKind === 'eval-case'
                  ? t('teamEval.promote.evalCaseBadge', 'Eval case')
                  : t('teamEval.promote.projectRuleBadge', 'Project rule')}
              </Badge>
              <span className="font-mono text-3xs text-muted-foreground">
                {preview.isNewFile
                  ? t('teamEval.promote.newFile', 'new file')
                  : t('teamEval.promote.patchFile', 'patch')}
              </span>
            </div>
            {preview.proposedContentHash && (
              <span className="font-mono text-3xs tabular-nums text-muted-foreground">
                {shortContentHash(preview.proposedContentHash)}
              </span>
            )}
          </div>

          {preview.sourceSummary && (
            <p className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
              {preview.sourceSummary}
            </p>
          )}

          <pre className="scrollbar-sleek max-h-56 overflow-auto bg-background/60 py-1.5 font-mono text-xs leading-5">
            {diffRows.map((row) => (
              <div
                key={row.key}
                className={cn('px-3 whitespace-pre-wrap break-all', DIFF_ROW_CLASSES[row.kind])}
              >
                {row.text}
              </div>
            ))}
          </pre>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {t(
                'teamEval.promote.targetScopeNote',
                'Writes directly to {{path}} as a Git-reviewable project file, never Bot memory.',
                { path: preview.targetRelativePath }
              )}
            </p>
            <div className="flex shrink-0 items-center gap-2">
              {onDismiss && (
                <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onDismiss}>
                  {t('common.dismiss', 'Dismiss')}
                </Button>
              )}
              {onConfirm && (
                <Button
                  type="button"
                  variant="messenger-primary"
                  size="xs"
                  disabled={busy}
                  onClick={() => void handleConfirm()}
                >
                  {showSpinner && <LoadingSpinner className="size-3" />}
                  {t('teamEval.promote.applyPatch', 'Write to {{path}}', {
                    path: preview.targetRelativePath
                  })}
                </Button>
              )}
            </div>
          </div>
          {error && (
            <p role="alert" className="border-t border-border px-3 py-1.5 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-card/60 px-3.5 py-3">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
            {t(
              'teamEval.promote.emptyHint',
              'Promote recurring failures or review findings into repository files such as AGENTS.md, docs/*.md, or .orca-team/evals/*.yaml — transparent, Git-reviewable, and zero Bot memory.'
            )}
          </p>
          {(onRequestRule || onRequestEvalCase) && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {onRequestRule && (
                <Button type="button" variant="outline" size="xs" onClick={onRequestRule}>
                  <FileDiff aria-hidden="true" />
                  {t('teamEval.promote.toAgentsMd', 'Promote to AGENTS.md')}
                </Button>
              )}
              {onRequestEvalCase && (
                <Button type="button" variant="outline" size="xs" onClick={onRequestEvalCase}>
                  <FileCode2 aria-hidden="true" />
                  {t('teamEval.promote.newEvalCase', 'New .orca-team/evals/ case')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
