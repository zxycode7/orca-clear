import { ContactRound, MessagesSquare, PanelsTopLeft, Settings } from 'lucide-react'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export type MessengerSection = 'messages' | 'contacts'

export function MessengerRail({
  project,
  section,
  onChange,
  onProjects,
  onWorkbench
}: {
  project: ReturnType<typeof useProjectChatDirectory>['projects'][number]
  section: MessengerSection
  onChange: (section: MessengerSection) => void
  onProjects: () => void
  onWorkbench: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = t('messenger.settings', 'Settings')
  return (
    <nav
      aria-label={t('appRail.navigationLabel', 'App navigation')}
      className="messenger-rail flex w-[72px] shrink-0 flex-col items-center px-1.5 py-3"
    >
      <button
        type="button"
        className="messenger-project-home"
        aria-label={t('messenger.projects', 'Projects')}
        onClick={onProjects}
      >
        <span className="messenger-workspace-mark">
          <RepoIconGlyph
            repoIcon={project.icon ?? { type: 'letters', text: Array.from(project.name)[0] ?? '·' }}
            color={project.color}
            className="size-9 shrink-0"
            iconClassName="size-9"
          />
        </span>
        <span>{t('messenger.projects', 'Projects')}</span>
      </button>
      <div className="messenger-rail-separator" />
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'messages' ? 'page' : undefined}
        onClick={() => onChange('messages')}
      >
        <MessagesSquare />
        <span>{t('messenger.messages', 'Messages')}</span>
      </button>
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'contacts' ? 'page' : undefined}
        onClick={() => onChange('contacts')}
      >
        <ContactRound />
        <span>{t('messenger.contacts', 'Contacts')}</span>
      </button>
      <button type="button" className="messenger-rail-item mt-auto" onClick={onWorkbench}>
        <PanelsTopLeft />
        <span>{t('messenger.workbench', 'Workbench')}</span>
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="mt-2 rounded-lg p-2"
            aria-label={settings}
            onClick={() => useAppStore.getState().openSettingsPage()}
          >
            <Settings className="size-5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{settings}</TooltipContent>
      </Tooltip>
    </nav>
  )
}
