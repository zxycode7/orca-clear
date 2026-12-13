import { useState } from 'react'
import { Columns2, Image as ImageIcon, SlidersHorizontal } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { EvidenceVisualProof } from '../../../../shared/bots/evidence-bundle'
import { TechnicalMetaChip } from './TechnicalMetaChip'

function isRenderableImageSrc(path: string): boolean {
  return /^(?:data:image\/|https?:\/\/|file:\/\/|blob:|\/)/i.test(path)
}

function resolveArtifactImageSrc(
  path: string,
  resolveSrc?: (artifactPath: string) => string | null
): string | null {
  if (resolveSrc) {
    return resolveSrc(path)
  }
  return isRenderableImageSrc(path) ? path : null
}

function ProofFrame({
  label,
  path,
  resolveSrc
}: {
  label: string
  path: string
  resolveSrc?: (artifactPath: string) => string | null
}) {
  const [failed, setFailed] = useState(false)
  const src = resolveArtifactImageSrc(path, resolveSrc)
  const fileLabel = path.startsWith('data:')
    ? label.toLowerCase()
    : (path.split(/[\\/]/).at(-1) ?? path)

  return (
    <figure className="overflow-hidden rounded-lg border border-border bg-muted/25">
      <figcaption className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-2.5 py-1 text-2xs font-medium text-muted-foreground">
        <span>{label}</span>
        <span className="truncate font-mono text-3xs">{fileLabel}</span>
      </figcaption>
      {src && !failed ? (
        <img
          src={src}
          alt={label}
          onError={() => setFailed(true)}
          className="block aspect-video w-full object-cover object-top"
        />
      ) : (
        <div className="flex aspect-video flex-col items-center justify-center gap-1.5 px-3 text-center text-muted-foreground">
          <ImageIcon aria-hidden="true" className="size-4 opacity-60" />
          <span className="max-w-full truncate font-mono text-2xs">{path}</span>
        </div>
      )}
    </figure>
  )
}

export function EvidenceVisualProofSection({
  proofs,
  resolveSrc
}: {
  proofs: readonly EvidenceVisualProof[]
  resolveSrc?: (artifactPath: string) => string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const [selectedId, setSelectedId] = useState(proofs[0]?.id ?? '')
  const [mode, setMode] = useState<'side-by-side' | 'compare'>('side-by-side')
  const [splitPct, setSplitPct] = useState(50)

  const active = proofs.find((proof) => proof.id === selectedId) ?? proofs[0]
  if (!active) {
    return null
  }

  const beforeSrc = active.beforePath
    ? resolveArtifactImageSrc(active.beforePath, resolveSrc)
    : null
  const afterSrc = resolveArtifactImageSrc(active.afterPath, resolveSrc)
  const canCompare = Boolean(active.beforePath && beforeSrc && afterSrc)

  return (
    <section className="space-y-2.5" aria-label={t('evidence.visualProof', 'Visual proof')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('evidence.visualProof', 'Visual proof')}
          </h4>
          {active.viewport && (
            <TechnicalMetaChip
              kind="signature"
              icon={null}
              copyable={false}
              value={active.viewport}
            />
          )}
        </div>

        {active.beforePath && (
          <div
            className="inline-flex rounded-md bg-muted p-0.5"
            role="group"
            aria-label={t('evidence.compareMode', 'Visual compare mode')}
          >
            <button
              type="button"
              aria-pressed={mode === 'side-by-side'}
              onClick={() => setMode('side-by-side')}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded-sm px-2 text-2xs font-medium',
                mode === 'side-by-side'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Columns2 aria-hidden="true" className="size-3" />
              {t('evidence.sideBySide', 'Side by side')}
            </button>
            <button
              type="button"
              aria-pressed={mode === 'compare'}
              onClick={() => setMode('compare')}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded-sm px-2 text-2xs font-medium',
                mode === 'compare'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <SlidersHorizontal aria-hidden="true" className="size-3" />
              {t('evidence.compare', 'Compare')}
            </button>
          </div>
        )}
      </div>

      {proofs.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {proofs.map((proof) => (
            <button
              key={proof.id}
              type="button"
              aria-pressed={proof.id === active.id}
              onClick={() => setSelectedId(proof.id)}
              className={cn(
                'rounded-md border px-2 py-1 text-2xs font-medium',
                proof.id === active.id
                  ? 'border-foreground/30 bg-accent text-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {proof.label}
            </button>
          ))}
        </div>
      )}

      {mode === 'compare' && canCompare && beforeSrc && afterSrc ? (
        <div className="space-y-2 rounded-lg border border-border bg-card p-2">
          <div className="relative aspect-video w-full overflow-hidden rounded-md border border-border bg-muted/25">
            <img
              src={afterSrc}
              alt={t('evidence.after', 'After')}
              className="block size-full object-cover object-top"
            />
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            >
              <img
                src={beforeSrc}
                alt={t('evidence.before', 'Before')}
                className="block size-full object-cover object-top"
              />
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-foreground/80"
              style={{ left: `${splitPct}%` }}
            />
          </div>
          <div className="flex items-center gap-2.5 px-1">
            <span className="font-mono text-3xs uppercase text-muted-foreground">
              {t('evidence.before', 'Before')}
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={splitPct}
              aria-label={t('evidence.compareSlider', 'Before and after split position')}
              onChange={(event) => setSplitPct(Number(event.target.value))}
              className="h-1 flex-1 cursor-pointer accent-foreground"
            />
            <span className="font-mono text-3xs uppercase text-muted-foreground">
              {t('evidence.after', 'After')}
            </span>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            'grid gap-2.5',
            active.beforePath ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
          )}
        >
          {active.beforePath && (
            <ProofFrame
              label={t('evidence.before', 'Before')}
              path={active.beforePath}
              resolveSrc={resolveSrc}
            />
          )}
          <ProofFrame
            label={t('evidence.after', 'After')}
            path={active.afterPath}
            resolveSrc={resolveSrc}
          />
        </div>
      )}
    </section>
  )
}
