import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { ContactRound, MessagesSquare, Settings } from 'lucide-react'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { WorkbenchMenu } from './WorkbenchMenu'
import { useTranslate } from '@/i18n/use-translate'

export type MessengerSection = 'messages' | 'contacts'

export function MessengerRail({
  project,
  section,
  onChange,
  onProjects
}: {
  project: ReturnType<typeof useProjectChatDirectory>['projects'][number]
  section: MessengerSection | 'workbench' | 'settings' | 'tools'
  onChange: (section: MessengerSection | 'settings') => void
  onProjects: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = t('messenger.settings', 'Settings')
  return (
    <nav
      data-messenger-rail=""
      aria-label={t('appRail.navigationLabel', 'App navigation')}
      className="messenger-rail scrollbar-sleek flex w-[72px] overflow-y-auto overflow-x-hidden shrink-0 flex-col items-center px-1.5 py-3"
    >
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'messages' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => onChange('messages'))}
      >
        <MessagesSquare />
        <span>{t('messenger.messages', 'Messages')}</span>
      </button>
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'contacts' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => onChange('contacts'))}
      >
        <ContactRound />
        <span>{t('messenger.contacts', 'Contacts')}</span>
      </button>
      <WorkbenchMenu />
      <div className="mt-auto" />
      <div className="messenger-rail-separator" />
      <button
        type="button"
        className="messenger-project-home"
        title={project.name}
        aria-label={t('messenger.projects', 'Projects')}
        onClick={() => navigateFromRail(onProjects)}
      >
        <span className="messenger-workspace-mark">
          <RepoIconGlyph
            repoIcon={project.icon ?? { type: 'letters', text: Array.from(project.name)[0] ?? '·' }}
            color={project.color}
            className="size-9 shrink-0"
            iconClassName="size-9"
          />
        </span>
        <span className="max-w-full truncate">{project.name}</span>
      </button>

      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'settings' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => onChange('settings'))}
      >
        <Settings />
        <span>{settings}</span>
      </button>
    </nav>
  )
}
