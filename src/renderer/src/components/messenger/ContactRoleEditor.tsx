import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBotHomeFile } from '@/components/settings/bots/use-bot-home-file'
import type { BotHome } from '@/components/settings/bots/bot-home-files'
import { resolveTeamPresetLocale } from '../../../../shared/bots/builtin-team-presets'
import {
  parseStructuredRoleSoul,
  type StructuredRoleFields
} from '../../../../shared/bots/structured-role-soul'
import { StructuredRoleFieldsForm } from './StructuredRoleFieldsForm'
import { TechnicalMetaChip } from './TechnicalMetaChip'

export type ContactRoleScope = 'default-template' | 'room-override'

export type ContactRoleEditorProps = {
  home?: BotHome
  name: string
  scope?: ContactRoleScope
  initialSoul?: string
  defaultRawOpen?: boolean
  onSaveSoul?: (
    nextSoul: string,
    fields: StructuredRoleFields
  ) => Promise<boolean | void> | boolean | void
  onClose: () => void
  onMore?: () => void
}

function ContactRoleEditorDialog({
  name,
  scope,
  diskSoul,
  readError,
  onRetryRead,
  onPersist,
  defaultRawOpen,
  onClose,
  onMore
}: {
  name: string
  scope: ContactRoleScope
  diskSoul: string | null
  readError: string | null
  onRetryRead?: () => void
  onPersist: (nextSoul: string, baseSoul: string) => Promise<'saved' | 'failed'>
  defaultRawOpen?: boolean
  onClose: () => void
  onMore?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const locale = resolveTeamPresetLocale(intlLocale)
  const [edit, setEdit] = useState<{ base: string; value: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState(false)

  const saved = diskSoul ?? ''
  const draft = edit?.value ?? saved
  const dirty = Boolean(edit && draft !== edit.base)
  const conflict = Boolean(edit && dirty && saved !== edit.base)

  const scopeBadgeLabel =
    scope === 'room-override'
      ? t('messenger.scopeRoomOverride', 'Room override · this room only')
      : t('messenger.scopeDefaultTemplate', 'Default template · new chats only')
  const scopeDescription =
    scope === 'room-override'
      ? t(
          'messenger.roomOverrideScope',
          'Changes apply only to this conversation. The contact default template stays unchanged.'
        )
      : t(
          'messenger.profileScope',
          'This profile is used for new conversations. Group-specific roles are edited in the group.'
        )

  const save = async () => {
    if (diskSoul === null || !dirty || conflict || saving) {
      return
    }
    setSaving(true)
    const status = await onPersist(draft, diskSoul).catch(() => 'failed' as const)
    setSaving(false)
    if (status === 'saved') {
      onClose()
    } else {
      setRefused(true)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          onClose()
        }
      }}
    >
      <DialogContent
        scrollable
        className="sm:max-w-xl"
        onPointerDownOutside={(event) => {
          if (dirty || saving) {
            event.preventDefault()
          }
        }}
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle>{name}</DialogTitle>
            <TechnicalMetaChip
              kind="signature"
              signal={scope === 'room-override' ? 'attention' : 'neutral'}
              copyable={false}
              icon={null}
              value={scopeBadgeLabel}
            />
          </div>
          <DialogDescription>{scopeDescription}</DialogDescription>
        </DialogHeader>

        {diskSoul !== null ? (
          <StructuredRoleFieldsForm
            name={name}
            draftSoul={draft}
            locale={locale}
            disabled={saving}
            defaultRawOpen={defaultRawOpen}
            onSoulChange={(nextSoul) => {
              setEdit({ base: edit?.base ?? saved, value: nextSoul })
              setRefused(false)
            }}
          />
        ) : readError ? (
          <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
            {readError}
            {onRetryRead && (
              <Button type="button" variant="ghost" size="sm" onClick={onRetryRead}>
                {t('settings.bots.retry', 'Retry')}
              </Button>
            )}
          </div>
        ) : (
          <div role="status" className="flex min-h-20 items-center justify-center">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          </div>
        )}

        {conflict && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          >
            {t('messenger.roleChanged', 'This role was edited elsewhere. Reload it before saving.')}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setEdit(null)
                setRefused(false)
              }}
            >
              {t('messenger.reloadRole', 'Reload role')}
            </Button>
          </div>
        )}
        {refused && !conflict && (
          <p role="alert" className="text-sm text-destructive">
            {t(
              'messenger.roleSaveFailed',
              'The role could not be saved. Your draft is still here.'
            )}
          </p>
        )}

        <DialogFooter>
          {onMore && (
            <Button
              type="button"
              variant="ghost-muted"
              size="sm"
              className="mr-auto"
              disabled={dirty || saving}
              onClick={onMore}
            >
              {t('messenger.contactSettings', 'More contact settings')}
            </Button>
          )}
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
            {t('bots.groups.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="messenger-primary"
            disabled={!dirty || saving || conflict}
            onClick={() => void save()}
          >
            {saving && <Loader2 className="animate-spin motion-reduce:animate-none" />}
            {t('bots.groups.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DiskBackedContactRoleEditor({
  home,
  name,
  scope,
  defaultRawOpen,
  onSaveSoul,
  onClose,
  onMore
}: {
  home: BotHome
  name: string
  scope: ContactRoleScope
  defaultRawOpen?: boolean
  onSaveSoul?: ContactRoleEditorProps['onSaveSoul']
  onClose: () => void
  onMore?: () => void
}): React.JSX.Element {
  const file = useBotHomeFile(home, 'SOUL.md')
  return (
    <ContactRoleEditorDialog
      name={name}
      scope={scope}
      diskSoul={file.disk}
      readError={file.readError}
      onRetryRead={() => void file.refresh()}
      defaultRawOpen={defaultRawOpen}
      onClose={onClose}
      onMore={onMore}
      onPersist={async (nextSoul, baseSoul) => {
        const status = await file.write(nextSoul, baseSoul).catch(() => null)
        if (status === 'saved') {
          await onSaveSoul?.(nextSoul, parseStructuredRoleSoul(nextSoul))
          return 'saved'
        }
        return 'failed'
      }}
    />
  )
}

export default function ContactRoleEditor({
  home,
  name,
  scope = 'default-template',
  initialSoul,
  defaultRawOpen,
  onSaveSoul,
  onClose,
  onMore
}: ContactRoleEditorProps): React.JSX.Element {
  if (home && initialSoul === undefined) {
    return (
      <DiskBackedContactRoleEditor
        home={home}
        name={name}
        scope={scope}
        defaultRawOpen={defaultRawOpen}
        onSaveSoul={onSaveSoul}
        onClose={onClose}
        onMore={onMore}
      />
    )
  }
  return (
    <ContactRoleEditorDialog
      name={name}
      scope={scope}
      diskSoul={initialSoul ?? ''}
      readError={null}
      defaultRawOpen={defaultRawOpen}
      onClose={onClose}
      onMore={onMore}
      onPersist={async (nextSoul) => {
        const outcome = await onSaveSoul?.(nextSoul, parseStructuredRoleSoul(nextSoul))
        return outcome === false ? 'failed' : 'saved'
      }}
    />
  )
}
