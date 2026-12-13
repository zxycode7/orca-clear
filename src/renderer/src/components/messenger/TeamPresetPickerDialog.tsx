import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { refreshBotHost } from '@/lib/bot-catalog'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { refreshBotHostGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { cn } from '@/lib/class-names'
import type { ProjectChatTarget } from '@/lib/project-chat-create'
import type { BotAgent } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BOT_GROUP_NAME_MAX_LENGTH } from '../../../../shared/bots/bot-group-pick'
import {
  BUILTIN_TEAM_PRESETS,
  resolveTeamPresetLocale,
  STATELESS_TEAM_NOTICE,
  type BuiltinTeamPresetId,
  type TeamPresetLocale
} from '../../../../shared/bots/builtin-team-presets'
import type { LocalAgentProbeResult } from '../../../../shared/bots/local-agent-probe'
import {
  bindTeamPresetSlots,
  type BoundTeamPresetSlot,
  type SlotBindingOverrides
} from '../../../../shared/bots/team-preset-slot-binding'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { TechnicalMetaChip } from './TechnicalMetaChip'
import { TeamPresetCard, TeamPresetSlotRow } from './TeamPresetSlotRow'

const SPINNER_DEFER_MS = 200

export type TeamPresetSlotOverrideInput = {
  slotId: string
  agent?: BotAgent
  readOnly?: boolean
}

export type TeamPresetCreateSelection = {
  presetId: BuiltinTeamPresetId
  name: string
  locale: TeamPresetLocale
  slotOverrides: TeamPresetSlotOverrideInput[]
}

export type TeamPresetPickerDialogProps = {
  open: boolean
  project: ProjectChatTarget
  probes: readonly LocalAgentProbeResult[]
  probing?: boolean
  onRefreshProbes?: () => void
  onOpenChange: (open: boolean) => void
  onCreated?: (group: BotGroup) => void
  onSubmitPreset?: (selection: TeamPresetCreateSelection) => Promise<BotGroup | void>
  initialPresetId?: BuiltinTeamPresetId
}

export function TeamPresetPickerDialog({
  open,
  project,
  probes,
  probing = false,
  onRefreshProbes,
  onOpenChange,
  onCreated,
  onSubmitPreset,
  initialPresetId = 'hardcore-engineering'
}: TeamPresetPickerDialogProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const locale = resolveTeamPresetLocale(intlLocale)
  const nameInputId = useId()

  const [presetId, setPresetId] = useState<BuiltinTeamPresetId>(initialPresetId)
  const [customName, setCustomName] = useState('')
  const [agentOverrides, setAgentOverrides] = useState<Partial<Record<string, BotAgent>>>({})
  const [readOnlyOverrides, setReadOnlyOverrides] = useState<Partial<Record<string, boolean>>>({})
  const [submitting, setSubmitting] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mutationRef = useRef<{ key: string; id: string } | null>(null)
  const spinnerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (spinnerRef.current !== null) {
        clearTimeout(spinnerRef.current)
      }
    },
    []
  )

  const preset = useMemo(
    () => BUILTIN_TEAM_PRESETS.find((item) => item.id === presetId) ?? BUILTIN_TEAM_PRESETS[0],
    [presetId]
  )

  const bindingOverrides = useMemo<SlotBindingOverrides>(() => {
    const out: Record<string, { agent: BotAgent }> = {}
    for (const slot of preset.slots) {
      const chosen = agentOverrides[slot.slotId]
      if (chosen) {
        out[slot.slotId] = { agent: chosen }
      }
    }
    return out
  }, [agentOverrides, preset.slots])

  const plan = useMemo(
    () => bindTeamPresetSlots(preset.slots, probes, { overrides: bindingOverrides }),
    [bindingOverrides, preset.slots, probes]
  )
  const bindingBySlot = useMemo(
    () =>
      new Map<string, BoundTeamPresetSlot>(
        plan.status === 'ready'
          ? plan.bindings.map((binding) => [binding.slotId, binding] as const)
          : []
      ),
    [plan]
  )

  const selectPreset = (nextId: BuiltinTeamPresetId) => {
    if (nextId === presetId) {
      return
    }
    setPresetId(nextId)
    setCustomName('')
    setAgentOverrides({})
    setReadOnlyOverrides({})
    setError(null)
  }

  const coverageBadge =
    plan.status === 'blocked'
      ? { signal: 'block' as const, label: t('teamPresets.status.blocked', 'No ready agents') }
      : plan.guidanceCode === 'heterogeneous-ready'
        ? {
            signal: 'pass' as const,
            label: t('teamPresets.status.heterogeneous', 'Heterogeneous · {{count}} agents', {
              count: plan.heterogeneousCoverage.distinctAssignedAgents
            })
          }
        : plan.guidanceCode === 'single-ready-agent'
          ? {
              signal: 'attention' as const,
              label: t('teamPresets.status.singleFallback', 'Single-agent fallback')
            }
          : {
              signal: 'attention' as const,
              label: t(
                'teamPresets.status.partialHeterogeneous',
                'Cross-model {{done}}/{{total}}',
                {
                  done: plan.heterogeneousCoverage.satisfiedPairs,
                  total: plan.heterogeneousCoverage.requestedPairs
                }
              )
            }

  const handleCreate = async () => {
    if (submitting || plan.status === 'blocked') {
      return
    }
    const resolvedName = (customName.trim() || preset.name[locale]).slice(
      0,
      BOT_GROUP_NAME_MAX_LENGTH
    )
    const slotOverrides: TeamPresetSlotOverrideInput[] = preset.slots.flatMap((slot) => {
      const agent = agentOverrides[slot.slotId]
      const readOnly = readOnlyOverrides[slot.slotId]
      if (agent === undefined && readOnly === undefined) {
        return []
      }
      return [
        {
          slotId: slot.slotId,
          ...(agent && { agent }),
          ...(readOnly !== undefined && { readOnly })
        }
      ]
    })

    setSubmitting(true)
    setError(null)
    if (spinnerRef.current !== null) {
      clearTimeout(spinnerRef.current)
    }
    spinnerRef.current = setTimeout(() => setShowSpinner(true), SPINNER_DEFER_MS)

    try {
      let createdGroup: BotGroup | undefined
      if (onSubmitPreset) {
        createdGroup =
          (await onSubmitPreset({
            presetId: preset.id,
            name: resolvedName,
            locale,
            slotOverrides
          })) ?? undefined
      } else {
        const key = JSON.stringify([
          project.hostId,
          project.id,
          preset.id,
          resolvedName,
          slotOverrides
        ])
        if (mutationRef.current?.key !== key) {
          mutationRef.current = { key, id: createNonSecureContextUuid() }
        }
        const response = await callBotGroupRpc<{ group: BotGroup }>(
          project,
          'bots.groups.createFromPreset',
          {
            clientMutationId: mutationRef.current.id,
            presetId: preset.id,
            projectId: project.id,
            projectHostId: 'local',
            name: resolvedName,
            locale,
            ...(slotOverrides.length > 0 ? { slotOverrides } : {})
          }
        )
        createdGroup = response.group
        const notify = (cause: unknown) => toast.error(botErrorText(cause))
        void refreshBotHost(project.hostId).catch(notify)
        void refreshBotHostGroups(project.hostId).catch(notify)
        void openBotGroup(createdGroup).catch(notify)
      }
      onOpenChange(false)
      if (createdGroup) {
        onCreated?.(createdGroup)
      }
    } catch (cause) {
      setError(botErrorText(cause))
    } finally {
      if (spinnerRef.current !== null) {
        clearTimeout(spinnerRef.current)
        spinnerRef.current = null
      }
      setSubmitting(false)
      setShowSpinner(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) {
          onOpenChange(false)
        }
      }}
    >
      <DialogContent scrollable className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('teamPresets.pickerTitle', 'Choose a team preset')}</DialogTitle>
          <DialogDescription>
            {t(
              'teamPresets.pickerDescription',
              '{{project}} · {{ready}} ready local agent(s) detected on this host.',
              { project: project.name, ready: plan.readyAgents.length }
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2 sm:grid-cols-2">
          {BUILTIN_TEAM_PRESETS.map((item) => (
            <TeamPresetCard
              key={item.id}
              preset={item}
              locale={locale}
              active={item.id === preset.id}
              disabled={submitting}
              onSelect={() => selectPreset(item.id)}
            />
          ))}
        </div>

        <section className="space-y-3 rounded-xl border border-border bg-card p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <TechnicalMetaChip
                  kind="signature"
                  signal={coverageBadge.signal}
                  value={coverageBadge.label}
                  copyable={false}
                  icon={null}
                />
                {plan.status === 'ready' && (
                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                    {t('teamPresets.slotCount', '{{count}} role(s)', {
                      count: preset.slots.length
                    })}
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {plan.guidance[locale]}
              </p>
            </div>
            {onRefreshProbes && (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                disabled={probing || submitting}
                onClick={onRefreshProbes}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={cn('size-3', probing && 'animate-spin motion-reduce:animate-none')}
                />
                {t('onboarding.reprobe', 'Re-probe')}
              </Button>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={nameInputId}>
              {t('teamPresets.teamNameLabel', 'Conversation name')}
            </Label>
            <Input
              id={nameInputId}
              value={customName}
              maxLength={BOT_GROUP_NAME_MAX_LENGTH}
              placeholder={preset.name[locale]}
              disabled={submitting}
              onChange={(event) => setCustomName(event.target.value)}
            />
          </div>

          <div className="space-y-2">
            {preset.slots.map((slot) => (
              <TeamPresetSlotRow
                key={slot.slotId}
                slot={slot}
                binding={bindingBySlot.get(slot.slotId)}
                locale={locale}
                readyAgents={plan.readyAgents}
                readOnly={readOnlyOverrides[slot.slotId] ?? slot.readOnly}
                disabled={submitting}
                switchId={`${nameInputId}-${slot.slotId}-ro`}
                onAgentChange={(agent) =>
                  setAgentOverrides((prev) => ({ ...prev, [slot.slotId]: agent }))
                }
                onReadOnlyChange={(readOnly) =>
                  setReadOnlyOverrides((prev) => ({ ...prev, [slot.slotId]: readOnly }))
                }
              />
            ))}
          </div>

          <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>{STATELESS_TEAM_NOTICE[locale]}</span>
          </p>
        </section>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {t('bots.groups.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="messenger-primary"
            disabled={submitting || plan.status === 'blocked'}
            onClick={() => void handleCreate()}
          >
            {showSpinner && (
              <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
            )}
            {preset.conversationKind === 'direct'
              ? t('teamPresets.createDirect', 'Create direct chat')
              : t('teamPresets.createTeam', 'Create team')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
