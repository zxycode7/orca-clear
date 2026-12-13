import { Plus, ShieldCheck, Trash2 } from 'lucide-react'
import {
  recommendAdversarialReviewers,
  type AgentModelIdentity,
  type ReviewerCandidate
} from '../../../../shared/bots/adversarial-heterogeneity'
import {
  ADVERSARIAL_LENSES,
  type AdversarialLens,
  type ProjectAgenda
} from '../../../../shared/bots/project-agenda'
import {
  adversarialHeterogeneityLabel,
  adversarialLensLabel
} from '../../../../shared/bots/project-agenda-labels'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  evaluateSlotHeterogeneity,
  type DraftAgendaApprovalState,
  type DraftReviewerSlot
} from './agenda-draft-state'
import { AgendaDraftBudgetCard } from './AgendaDraftBudgetCard'
import { AgendaDraftGatesCard } from './AgendaDraftGatesCard'
import { formatMemberSignature, TechnicalMetaChip } from './TechnicalMetaChip'

export function AgendaDraftControls({
  plan,
  candidates,
  implementers,
  state,
  onChange
}: {
  plan: ProjectAgenda
  candidates: readonly ReviewerCandidate[]
  implementers: readonly AgentModelIdentity[]
  state: DraftAgendaApprovalState
  onChange: (next: DraftAgendaApprovalState) => void
}) {
  const t = useTranslate()

  const slotChecks = state.reviewers.map((slot) => ({
    slot,
    ...evaluateSlotHeterogeneity(slot, candidates, implementers)
  }))
  const anyHeterogeneous = slotChecks.some((entry) => entry.heterogeneous)

  const toggleAdversarial = (checked: boolean) => {
    if (!checked) {
      onChange({ ...state, adversarialEnabled: false })
      return
    }
    const seeded: DraftReviewerSlot[] =
      state.reviewers.length > 0
        ? state.reviewers
        : recommendAdversarialReviewers(
            candidates,
            implementers,
            Math.min(2, candidates.length)
          ).map((slot, index) => ({
            id: `rev-${index + 1}`,
            memberId: slot.memberId,
            lens: slot.lens
          }))
    onChange({ ...state, adversarialEnabled: true, reviewers: seeded })
  }

  const updateSlot = (id: string, patch: Partial<DraftReviewerSlot>) => {
    onChange({
      ...state,
      reviewers: state.reviewers.map((slot) => (slot.id === id ? { ...slot, ...patch } : slot))
    })
  }

  const addReviewerSlot = () => {
    if (state.reviewers.length >= 3 || candidates.length === 0) {
      return
    }
    const usedMembers = new Set(state.reviewers.map((slot) => slot.memberId))
    const usedLenses = new Set(state.reviewers.map((slot) => slot.lens))
    const nextCandidate =
      candidates.find((candidate) => !usedMembers.has(candidate.id)) ?? candidates[0]
    const nextLens =
      ADVERSARIAL_LENSES.find((lens) => !usedLenses.has(lens)) ?? ADVERSARIAL_LENSES[0]
    onChange({
      ...state,
      reviewers: [
        ...state.reviewers,
        {
          id: `rev-${Date.now()}-${state.reviewers.length + 1}`,
          memberId: nextCandidate.id,
          lens: nextLens
        }
      ]
    })
  }

  const removeReviewerSlot = (id: string) => {
    if (state.reviewers.length <= 1) {
      return
    }
    onChange({
      ...state,
      reviewers: state.reviewers.filter((slot) => slot.id !== id)
    })
  }

  return (
    <div className="space-y-3">
      <AgendaDraftGatesCard plan={plan} state={state} onChange={onChange} />

      <section
        aria-label={t('agenda.adversarialToggleTitle', 'Cross-model adversarial review')}
        className="space-y-2.5 rounded-lg border border-border bg-card p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <label
              htmlFor="agenda-adversarial-toggle"
              className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-foreground"
            >
              <ShieldCheck className="size-3.5 text-muted-foreground" />
              <span>{t('agenda.adversarialToggleTitle', 'Cross-model adversarial review')}</span>
            </label>
            <p className="text-2xs text-muted-foreground">
              {t(
                'agenda.adversarialToggleHint',
                'Parallel read-only reviewers inspect final diffs after gates pass.'
              )}
            </p>
          </div>
          <Switch
            id="agenda-adversarial-toggle"
            size="compact"
            checked={state.adversarialEnabled}
            disabled={candidates.length === 0}
            onCheckedChange={toggleAdversarial}
          />
        </div>

        {state.adversarialEnabled && (
          <div className="space-y-2 border-t border-border pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TechnicalMetaChip
                kind="signature"
                icon={null}
                copyable={false}
                signal={anyHeterogeneous ? 'pass' : 'attention'}
                value={adversarialHeterogeneityLabel(t, anyHeterogeneous)}
              />
              {state.reviewers.length < 3 && candidates.length > 0 && (
                <Button size="xs" variant="ghost" onClick={addReviewerSlot}>
                  <Plus />
                  {t('agenda.addReviewer', 'Add reviewer')}
                </Button>
              )}
            </div>
            <div className="space-y-2">
              {slotChecks.map(({ slot, candidate, heterogeneous }) => (
                <div
                  key={slot.id}
                  className="space-y-1.5 rounded-md border border-border bg-background p-2"
                >
                  <div className="flex items-center gap-1.5">
                    <Select
                      value={slot.memberId}
                      onValueChange={(memberId) => updateSlot(slot.id, { memberId })}
                    >
                      <SelectTrigger size="xs" density="compact" className="min-w-0 flex-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {candidates.map((entry) => (
                          <SelectItem key={entry.id} value={entry.id}>
                            {entry.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={slot.lens}
                      onValueChange={(lens) =>
                        updateSlot(slot.id, { lens: lens as AdversarialLens })
                      }
                    >
                      <SelectTrigger size="xs" density="compact" className="min-w-0 flex-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ADVERSARIAL_LENSES.map((lens) => (
                          <SelectItem key={lens} value={lens}>
                            {adversarialLensLabel(t, lens)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {state.reviewers.length > 1 && (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t('agenda.removeReviewer', 'Remove reviewer')}
                        onClick={() => removeReviewerSlot(slot.id)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                  {candidate && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <TechnicalMetaChip
                        kind="signature"
                        copyable={false}
                        value={formatMemberSignature({
                          agent: candidate.agent,
                          model: candidate.model,
                          access: t('agenda.readOnly', 'Read-only')
                        })}
                      />
                      <TechnicalMetaChip
                        kind="signature"
                        icon={null}
                        copyable={false}
                        signal={heterogeneous ? 'pass' : 'attention'}
                        value={adversarialHeterogeneityLabel(t, heterogeneous)}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <AgendaDraftBudgetCard state={state} onChange={onChange} />
    </div>
  )
}
