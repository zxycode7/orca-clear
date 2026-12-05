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
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHomeFile } from '@/components/settings/bots/use-bot-home-file'
import type { BotHome } from '@/components/settings/bots/bot-home-files'
import { readContactRole, writeContactRole } from '../../../../shared/bots/contact-role'

export default function ContactRoleEditor({
  home,
  name,
  onClose,
  onMore
}: {
  home: BotHome
  name: string
  onClose: () => void
  onMore: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const file = useBotHomeFile(home, 'SOUL.md')
  const [edit, setEdit] = useState<{ base: string; value: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState(false)
  const saved = file.disk === null ? '' : readContactRole(file.disk)
  const draft = edit?.value ?? saved
  const dirty = !!edit && draft.trim() !== edit.base
  const conflict = !!edit && dirty && saved !== edit.base
  const save = async () => {
    if (file.disk === null || !dirty || conflict || saving) {
      return
    }
    setSaving(true)
    const status = await file
      .write(writeContactRole(file.disk, name, draft), file.disk)
      .catch(() => null)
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
        className="sm:max-w-md"
        onPointerDownOutside={(event) => {
          if (dirty || saving) {
            event.preventDefault()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>
            {t(
              'messenger.profileScope',
              'This profile is used for new conversations. Group-specific roles are edited in the group.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="messenger-contact-role">
            {t('messenger.role', 'Role and responsibilities')}
          </Label>
          {file.disk !== null ? (
            <Textarea
              id="messenger-contact-role"
              autoFocus
              value={draft}
              rows={4}
              disabled={saving}
              onChange={(event) => {
                setEdit({ base: edit?.base ?? saved, value: event.target.value })
                setRefused(false)
              }}
            />
          ) : file.readError ? (
            <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
              {file.readError}
              <Button variant="ghost" size="sm" onClick={() => void file.refresh()}>
                {t('settings.bots.retry', 'Retry')}
              </Button>
            </div>
          ) : (
            <div role="status" className="flex min-h-16 items-center justify-center">
              <Loader2 className="size-4 animate-spin" />
            </div>
          )}
        </div>
        {conflict && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          >
            {t('messenger.roleChanged', 'This role was edited elsewhere. Reload it before saving.')}
            <Button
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
          <Button
            variant="ghost-muted"
            size="sm"
            className="mr-auto"
            disabled={dirty || saving}
            onClick={onMore}
          >
            {t('messenger.contactSettings', 'More contact settings')}
          </Button>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            {t('bots.groups.cancel', 'Cancel')}
          </Button>
          <Button
            variant="messenger-primary"
            disabled={!dirty || saving || conflict}
            onClick={() => void save()}
          >
            {saving ? <Loader2 className="animate-spin" /> : null}
            {t('bots.groups.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
