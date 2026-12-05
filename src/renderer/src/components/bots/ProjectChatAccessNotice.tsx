import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { requestProjectChatAdoption } from '@/lib/project-chat-intent'

export function ProjectChatAccessNotice({ group }: { group: BotGroup }): React.JSX.Element {
  const t = useTranslate()
  return group.projectId ? (
    <p className="border-t p-3 text-center text-xs text-muted-foreground">
      {t('projectChats.archivedChat', 'Archived chat')}
    </p>
  ) : (
    <Button
      className="m-4 self-center"
      variant="outline"
      onClick={() => requestProjectChatAdoption(group)}
    >
      {t('messenger.bindChat', 'Choose a project to continue this chat')}
    </Button>
  )
}
