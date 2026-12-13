import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { ContactRound, Inbox, MessagesSquare, Settings } from 'lucide-react'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { WorkbenchMenu } from './WorkbenchMenu'
import { useTranslate } from '@/i18n/use-translate'

export type MessengerSection = 'messages' | 'needs-you' | 'contacts'

export function MessengerRail({
  project,
  section,
  needsYouCount = 0,
  onChange,
  onProjects
}: {
  project: ReturnType<typeof useProjectChatDirectory>['projects'][number]
  section: MessengerSection | 'workbench' | 'settings' | 'tools'
  needsYouCount?: number
  onChange: (section: MessengerSection | 'settings') => void
  onProjects: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = t('messenger.settings', 'Settings')
  const needsYouTitle = t('needsYou.inboxTitle', 'Needs You')
  return (
    <nav
      data-messenger-rail=""
      aria-label={t('appRail.navigationLabel', 'App navigation')}
      className="messenger-rail scrollbar-sleek flex w-[72px] shrink-0 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto px-1.5 py-2.5"
    >
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'messages' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => onChange('messages'))}
      >
        <MessagesSquare aria-hidden="true" />
        <span className="max-w-full truncate px-1">{t('messenger.messages', 'Messages')}</span>
      </button>
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'needs-you' ? 'page' : undefined}
        aria-label={
          needsYouCount > 0
            ? t('needsYou.railWithCount', 'Needs You ({{count}})', { count: needsYouCount })
            : undefined
        }
        onClick={() => navigateFromRail(() => onChange('needs-you'))}
      >
        <Inbox aria-hidden="true" />
        <span className="max-w-full truncate px-1">{needsYouTitle}</span>
        {needsYouCount > 0 && (
          <span
            data-slot="needs-you-rail-badge"
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-border bg-card px-1 font-mono text-3xs font-medium leading-none tabular-nums text-foreground shadow-xs"
          >
            {needsYouCount > 99 ? '99+' : needsYouCount}
          </span>
        )}
      </button>
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'contacts' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => onChange('contacts'))}
      >
        <ContactRound aria-hidden="true" />
        <span className="max-w-full truncate px-1">{t('messenger.contacts', 'Contacts')}</span>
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
        <span className="max-w-full truncate px-1">{project.name}</span>
      </button>

      <button
        type="button"
        className="messenger-rail-item"
        aria-current={section === 'settings' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => onChange('settings'))}
      >
        <Settings aria-hidden="true" />
        <span className="max-w-full truncate px-1">{settings}</span>
      </button>
    </nav>
  )
}
