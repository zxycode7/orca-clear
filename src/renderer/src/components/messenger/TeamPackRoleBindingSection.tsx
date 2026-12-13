import { Eye, Pencil } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { resolveTeamPresetLocale } from '../../../../shared/bots/builtin-team-presets'
import type { TeamPackRoleReviewItem } from '../../../../shared/bots/team-pack-rpc-contracts'
import type {
  BoundTeamPresetSlot,
  TeamPresetSlotBindingPlan
} from '../../../../shared/bots/team-preset-slot-binding'
import {
  TechnicalMetaChip,
  formatMemberSignature,
  type TechnicalMetaSignal
} from './TechnicalMetaChip'

export type TeamPackRoleBindingSectionProps = {
  leadRole: string
  roles: readonly TeamPackRoleReviewItem[]
  bindingPlan: TeamPresetSlotBindingPlan
}

export function TeamPackRoleBindingSection({
  leadRole,
  roles,
  bindingPlan
}: TeamPackRoleBindingSectionProps): React.JSX.Element {
  const t = useTranslate()
  const locale = resolveTeamPresetLocale(useIntlLocale())
  const bindingBySlot = new Map<string, BoundTeamPresetSlot>(
    bindingPlan.status === 'ready'
      ? bindingPlan.bindings.map((binding) => [binding.slotId, binding] as const)
      : []
  )

  const coverageChip =
    bindingPlan.status === 'blocked'
      ? { signal: 'block' as const, label: t('teamPack.binding.blocked', 'No ready local agents') }
      : bindingPlan.guidanceCode === 'heterogeneous-ready'
        ? {
            signal: 'pass' as const,
            label: t('teamPack.binding.heterogeneous', 'Heterogeneous · {{count}} agents', {
              count: bindingPlan.heterogeneousCoverage.distinctAssignedAgents
            })
          }
        : bindingPlan.guidanceCode === 'single-ready-agent'
          ? {
              signal: 'attention' as const,
              label: t('teamPack.binding.singleFallback', 'Single-agent fallback')
            }
          : {
              signal: 'attention' as const,
              label: t('teamPack.binding.partial', 'Cross-model {{done}}/{{total}}', {
                done: bindingPlan.heterogeneousCoverage.satisfiedPairs,
                total: bindingPlan.heterogeneousCoverage.requestedPairs
              })
            }

  return (
    <section
      className="space-y-2"
      aria-label={t('teamPack.roles.heading', 'Roles & local agent binding')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('teamPack.roles.heading', 'Roles & local agent binding')}
        </h3>
        <TechnicalMetaChip
          kind="signature"
          signal={coverageChip.signal}
          copyable={false}
          icon={null}
          value={coverageChip.label}
        />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {bindingPlan.guidance[locale]}
      </p>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {roles.map(({ role }) => {
          const binding = bindingBySlot.get(role.id)
          const bindingSignal: TechnicalMetaSignal = !binding
            ? 'block'
            : binding.heterogeneousFrom && !binding.heterogeneousSatisfied
              ? 'attention'
              : 'pass'
          return (
            <div key={role.id} data-role-id={role.id} className="space-y-1 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium text-foreground">
                    {role.name ?? role.id}
                  </span>
                  {role.id === leadRole && (
                    <Badge variant="outline">{t('teamPack.role.lead', 'Lead')}</Badge>
                  )}
                  {role.adversarialLens && (
                    <span className="font-mono text-2xs text-muted-foreground">
                      {role.adversarialLens}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <TechnicalMetaChip
                    kind="signature"
                    copyable={false}
                    signal={role.readOnly ? 'neutral' : 'attention'}
                    icon={
                      role.readOnly ? (
                        <Eye aria-hidden="true" className="size-3 shrink-0" />
                      ) : (
                        <Pencil aria-hidden="true" className="size-3 shrink-0" />
                      )
                    }
                    value={
                      role.readOnly
                        ? t('teamPack.access.readOnly', 'Read-only')
                        : t('teamPack.access.writable', 'Writable')
                    }
                  />
                  <TechnicalMetaChip
                    kind="signature"
                    copyable={false}
                    signal={bindingSignal}
                    value={
                      binding
                        ? formatMemberSignature({
                            agent: binding.displayName,
                            model: binding.model,
                            access: binding.heterogeneousFrom
                              ? binding.heterogeneousSatisfied
                                ? `≠ ${binding.heterogeneousFrom}`
                                : `= ${binding.heterogeneousFrom}`
                              : undefined
                          })
                        : t('teamPack.binding.unavailable', 'Unavailable')
                    }
                  />
                </div>
              </div>
              {role.description && (
                <p className="text-xs leading-snug text-muted-foreground">{role.description}</p>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
