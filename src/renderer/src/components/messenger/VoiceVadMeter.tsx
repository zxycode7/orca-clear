import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

const VAD_BAR_IDS = ['bar-0', 'bar-1', 'bar-2', 'bar-3', 'bar-4', 'bar-5', 'bar-6'] as const
const IDLE_BARS: readonly number[] = [0.18, 0.18, 0.18, 0.18, 0.18, 0.18, 0.18]
const ACTIVE_BARS: readonly number[] = [0.35, 0.68, 0.92, 0.56, 0.86, 0.52, 0.3]
const STANDBY_BARS: readonly number[] = [0.22, 0.3, 0.26, 0.32, 0.24, 0.28, 0.22]

function formatElapsedClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(clamped / 60)
  const seconds = clamped % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export type VoiceVadMeterProps = {
  listening: boolean
  vadActive: boolean
  vadLevels?: readonly number[]
  elapsedSeconds: number
}

export function VoiceVadMeter({
  listening,
  vadActive,
  vadLevels,
  elapsedSeconds
}: VoiceVadMeterProps): React.JSX.Element {
  const t = useTranslate()
  const reducedMotion = usePrefersReducedMotion()
  const bars = listening ? (vadLevels ?? (vadActive ? ACTIVE_BARS : STANDBY_BARS)) : IDLE_BARS

  return (
    <div className="flex items-center gap-2">
      <div
        aria-hidden="true"
        className="flex h-5 w-12 shrink-0 items-center justify-center gap-0.5"
      >
        {VAD_BAR_IDS.map((barId, index) => {
          const level = bars[index] ?? 0.2
          const normalized = Math.max(0.15, Math.min(1, reducedMotion && listening ? 0.45 : level))
          const heightPx = Math.round(normalized * 16)
          return (
            <span
              key={barId}
              style={{ height: `${heightPx}px` }}
              className={cn(
                'w-0.5 rounded-full transition-[height,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                listening
                  ? vadActive
                    ? 'bg-foreground/85'
                    : 'bg-foreground/45'
                  : 'bg-muted-foreground/30'
              )}
            />
          )
        })}
      </div>
      <span className="w-11 shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
        {listening ? formatElapsedClock(elapsedSeconds) : t('voice.standby', 'Ready')}
      </span>
    </div>
  )
}
