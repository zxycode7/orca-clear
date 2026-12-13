import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotAgent } from '../../../../shared/bot-types'
import { lookAroundSupported } from '../../../../shared/bots/bot-look-around'
import type {
  BuiltinTeamPreset,
  TeamPresetCategory,
  TeamPresetLocale,
  TeamPresetSlot
} from '../../../../shared/bots/builtin-team-presets'
import type { LocalAgentProbeResult } from '../../../../shared/bots/local-agent-probe'
import type { BoundTeamPresetSlot } from '../../../../shared/bots/team-preset-slot-binding'
import { TechnicalMetaChip } from './TechnicalMetaChip'

const CATEGORY_LABELS: Readonly<Record<TeamPresetCategory, [string, string]>> = {
  engineering: ['teamPresets.category.engineering', 'Engineering'],
  design: ['teamPresets.category.design', 'Design'],
  audit: ['teamPresets.category.audit', 'Audit'],
  research: ['teamPresets.category.research', 'Research'],
  direct: ['teamPresets.category.direct', 'Direct']
}

export function TeamPresetCard({
  preset,
  locale,
  active,
  disabled,
  onSelect
}: {
  preset: BuiltinTeamPreset
  locale: TeamPresetLocale
  active: boolean
  disabled: boolean
  onSelect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [catKey, catFallback] = CATEGORY_LABELS[preset.category]
  return (
    <button
      type="button"
      data-preset-id={preset.id}
      aria-pressed={active}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'rounded-xl border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active
          ? 'border-foreground/45 bg-accent/70 shadow-xs'
          : 'border-border bg-card hover:bg-accent/40'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-semibold text-foreground">
          {preset.name[locale]}
        </span>
        <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
          {t(catKey, catFallback)} · {preset.slots.length}
        </span>
      </div>
      <p className="mt-1 truncate text-xs text-muted-foreground">{preset.tagline[locale]}</p>
    </button>
  )
}

export function TeamPresetSlotRow({
  slot,
  binding,
  locale,
  readyAgents,
  readOnly,
  disabled,
  switchId,
  onAgentChange,
  onReadOnlyChange
}: {
  slot: TeamPresetSlot
  binding?: BoundTeamPresetSlot
  locale: TeamPresetLocale
  readyAgents: readonly LocalAgentProbeResult[]
  readOnly: boolean
  disabled: boolean
  switchId: string
  onAgentChange: (agent: BotAgent) => void
  onReadOnlyChange: (readOnly: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const hostReadOnlyCapable = binding ? lookAroundSupported(binding.agent) : true

  return (
    <div
      data-slot-id={slot.slotId}
      className="flex flex-col gap-2.5 rounded-lg border border-border bg-background/70 p-2.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium text-foreground">{slot.defaultName[locale]}</span>
          {slot.isLead && <Badge variant="outline">{t('teamPresets.leadBadge', 'Lead')}</Badge>}
          {binding?.heterogeneousFrom && (
            <TechnicalMetaChip
              kind="signature"
              signal={binding.heterogeneousSatisfied ? 'pass' : 'attention'}
              copyable={false}
              icon={null}
              value={
                binding.heterogeneousSatisfied
                  ? t('teamPresets.crossModel', 'Cross-model')
                  : t('teamPresets.sameProvider', 'Same provider')
              }
            />
          )}
        </div>
        <p className="text-xs leading-snug text-muted-foreground">{slot.roleSummary[locale]}</p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5">
          <Switch
            id={switchId}
            size="compact"
            disabled={disabled}
            checked={readOnly}
            onCheckedChange={onReadOnlyChange}
          />
          <Label htmlFor={switchId}>
            <span className="text-xs text-muted-foreground">
              {readOnly && !hostReadOnlyCapable
                ? t('teamPresets.promptReadOnly', 'Prompt read-only')
                : t('teamPresets.readOnly', 'Read-only')}
            </span>
          </Label>
        </div>

        {readyAgents.length > 0 && binding ? (
          <Select
            value={binding.agent}
            disabled={disabled}
            onValueChange={(nextAgent) => onAgentChange(nextAgent as BotAgent)}
          >
            <SelectTrigger size="sm" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {readyAgents.map((agentProbe) => (
                <SelectItem key={agentProbe.agent} value={agentProbe.agent}>
                  {agentProbe.displayName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="font-mono text-2xs text-muted-foreground">
            {t('teamPresets.unassigned', 'Unavailable')}
          </span>
        )}
      </div>
    </div>
  )
}
