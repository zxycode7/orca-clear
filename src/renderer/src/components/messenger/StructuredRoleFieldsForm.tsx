import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, ShieldCheck, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { STATELESS_TEAM_NOTICE } from '../../../../shared/bots/builtin-team-presets'
import {
  applyStructuredRoleFields,
  parseStructuredRoleSoul,
  type StructuredRoleFields,
  type StructuredRoleLocale
} from '../../../../shared/bots/structured-role-soul'
import { TechnicalMetaChip } from './TechnicalMetaChip'

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '').trim())
    .filter(Boolean)
}

export type StructuredRoleFieldsFormProps = {
  name: string
  draftSoul: string
  locale: StructuredRoleLocale
  disabled?: boolean
  defaultRawOpen?: boolean
  onSoulChange: (nextSoul: string) => void
}

export function StructuredRoleFieldsForm({
  name,
  draftSoul,
  locale,
  disabled = false,
  defaultRawOpen = false,
  onSoulChange
}: StructuredRoleFieldsFormProps): React.JSX.Element {
  const t = useTranslate()
  const baseId = useId()
  const parsed = useMemo(() => parseStructuredRoleSoul(draftSoul), [draftSoul])
  const [summaryText, setSummaryText] = useState(parsed.summary)
  const [deliveryRulesText, setDeliveryRulesText] = useState(parsed.deliveryRules.join('\n'))
  const [boundariesText, setBoundariesText] = useState(parsed.boundaries.join('\n'))
  const [specialtyInput, setSpecialtyInput] = useState('')
  const [rawOpen, setRawOpen] = useState(defaultRawOpen)
  const lastStructuredSoulRef = useRef<string | null>(null)

  useEffect(() => {
    if (lastStructuredSoulRef.current === draftSoul) {
      return
    }
    const next = parseStructuredRoleSoul(draftSoul)
    setSummaryText(next.summary)
    setDeliveryRulesText(next.deliveryRules.join('\n'))
    setBoundariesText(next.boundaries.join('\n'))
  }, [draftSoul])

  const emitStructuredPatch = (patch: Partial<StructuredRoleFields>) => {
    const nextSoul = applyStructuredRoleFields(draftSoul, patch, {
      fallbackName: name,
      headingLocale: parsed.headingLocale ?? locale
    })
    lastStructuredSoulRef.current = nextSoul
    onSoulChange(nextSoul)
  }

  const commitSpecialty = (raw: string) => {
    const parts = raw
      .split(/[,，]/u)
      .map((item) => item.trim())
      .filter(Boolean)
    if (parts.length === 0) {
      return
    }
    const existingLower = new Set(parsed.specialties.map((item) => item.toLowerCase()))
    const added = parts.filter((item) => !existingLower.has(item.toLowerCase()))
    if (added.length > 0) {
      emitStructuredPatch({ specialties: [...parsed.specialties, ...added] })
    }
    setSpecialtyInput('')
  }

  const removeSpecialty = (tagToRemove: string) => {
    const idx = parsed.specialties.indexOf(tagToRemove)
    if (idx === -1) {
      return
    }
    emitStructuredPatch({
      specialties: parsed.specialties.filter((_, itemIndex) => itemIndex !== idx)
    })
  }

  const keyedSpecialties = useMemo(() => {
    const seen = new Map<string, number>()
    return parsed.specialties.map((tag) => {
      const count = (seen.get(tag) ?? 0) + 1
      seen.set(tag, count)
      return { tag, key: count === 1 ? tag : `${tag}::${count}` }
    })
  }, [parsed.specialties])

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        <span>{STATELESS_TEAM_NOTICE[locale]}</span>
      </p>

      <div className="grid gap-1.5">
        <Label htmlFor={`${baseId}-summary`}>
          {t('messenger.roleSummary', 'One-line role summary')}
        </Label>
        <Input
          id={`${baseId}-summary`}
          autoFocus
          disabled={disabled}
          value={summaryText}
          placeholder={t(
            'messenger.roleSummaryPlaceholder',
            'Concise responsibility for this worker'
          )}
          onChange={(event) => {
            const nextValue = event.target.value
            setSummaryText(nextValue)
            emitStructuredPatch({ summary: nextValue })
          }}
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${baseId}-specialty`}>
          {t('messenger.roleSpecialties', 'Specialty tags')}
        </Label>
        {keyedSpecialties.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {keyedSpecialties.map(({ tag, key }) => (
              <span
                key={key}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-xs text-foreground"
              >
                <span>{tag}</span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t('messenger.removeSpecialty', 'Remove {{tag}}', { tag })}
                  onClick={() => removeSpecialty(tag)}
                  className="inline-flex size-3.5 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40"
                >
                  <X aria-hidden="true" className="size-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <Input
            id={`${baseId}-specialty`}
            disabled={disabled}
            value={specialtyInput}
            placeholder={t('messenger.specialtyPlaceholder', 'Add specialty and press Enter')}
            onChange={(event) => setSpecialtyInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) {
                return
              }
              if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault()
                commitSpecialty(specialtyInput)
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !specialtyInput.trim()}
            onClick={() => commitSpecialty(specialtyInput)}
          >
            <Plus aria-hidden="true" />
            {t('common.add', 'Add')}
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${baseId}-delivery`}>
            {t('messenger.deliveryRules', 'Delivery rules')}
          </Label>
          <Textarea
            id={`${baseId}-delivery`}
            rows={3}
            disabled={disabled}
            value={deliveryRulesText}
            placeholder={t(
              'messenger.deliveryRulesPlaceholder',
              'One verification or output rule per line'
            )}
            onChange={(event) => {
              const nextValue = event.target.value
              setDeliveryRulesText(nextValue)
              emitStructuredPatch({ deliveryRules: splitLines(nextValue) })
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${baseId}-boundaries`}>
            {t('messenger.roleBoundaries', 'Boundaries')}
          </Label>
          <Textarea
            id={`${baseId}-boundaries`}
            rows={3}
            disabled={disabled}
            value={boundariesText}
            placeholder={t(
              'messenger.boundariesPlaceholder',
              'One hard prohibition or scope limit per line'
            )}
            onChange={(event) => {
              const nextValue = event.target.value
              setBoundariesText(nextValue)
              emitStructuredPatch({ boundaries: splitLines(nextValue) })
            }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
        <div className="min-w-0">
          <Label htmlFor={`${baseId}-readonly`}>
            {t('messenger.readOnlyAccess', 'Read-only access')}
          </Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t(
              'messenger.readOnlyHint',
              'Restricts this role to code inspection and review without workspace edits.'
            )}
          </p>
        </div>
        <Switch
          id={`${baseId}-readonly`}
          disabled={disabled}
          checked={parsed.readOnly}
          onCheckedChange={(checked) => emitStructuredPatch({ readOnly: checked })}
        />
      </div>

      <Collapsible open={rawOpen} onOpenChange={setRawOpen}>
        <div className="rounded-lg border border-border bg-card">
          <CollapsibleTrigger
            type="button"
            variant="summary"
            aria-expanded={rawOpen}
            className="w-full"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {rawOpen ? (
                <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
              ) : (
                <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
              )}
              <span className="font-mono text-xs font-medium text-foreground">SOUL.md</span>
              <span className="truncate text-xs text-muted-foreground">
                {t('messenger.rawSoulSubtitle', 'Raw Markdown')}
              </span>
            </span>
            {parsed.customSections.length > 0 && (
              <TechnicalMetaChip
                kind="signature"
                copyable={false}
                icon={null}
                value={t('messenger.customSectionsPreserved', '{{count}} custom preserved', {
                  count: parsed.customSections.length
                })}
              />
            )}
          </CollapsibleTrigger>
          <CollapsibleContent animation="fade">
            <div className="border-t border-border p-3">
              <Textarea
                aria-label={t('messenger.rawSoulAria', 'Raw SOUL.md Markdown')}
                rows={8}
                disabled={disabled}
                value={draftSoul}
                onChange={(event) => {
                  lastStructuredSoulRef.current = null
                  onSoulChange(event.target.value)
                }}
              />
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  )
}
