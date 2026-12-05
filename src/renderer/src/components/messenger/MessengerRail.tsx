import { MessagesSquare, FolderClosed, ContactRound, PanelsTopLeft, Settings } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export type MessengerSection = 'messages' | 'contacts'

export function MessengerRail({
  section,
  onChange,
  onProjects,
  onWorkbench
}: {
  onProjects: () => void
  onWorkbench: () => void
  section: MessengerSection
  onChange: (section: MessengerSection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const items = [
    {
      id: 'projects',
      label: t('messenger.projects', 'Projects'),
      icon: FolderClosed,
      action: onProjects
    },
    {
      id: 'messages',
      label: t('messenger.messages', 'Messages'),
      icon: MessagesSquare,
      action: () => onChange('messages')
    },
    {
      id: 'contacts',
      label: t('messenger.contacts', 'Contacts'),
      icon: ContactRound,
      action: () => onChange('contacts')
    },
    {
      id: 'workbench',
      label: t('messenger.workbench', 'Workbench'),
      icon: PanelsTopLeft,
      action: onWorkbench
    }
  ]
  const settings = t('messenger.settings', 'Settings')
  return (
    <nav
      aria-label={t('appRail.navigationLabel', 'App navigation')}
      className="flex w-[72px] shrink-0 flex-col items-center gap-2 border-r bg-sidebar px-1.5 py-3 text-sidebar-foreground"
    >
      {items.map(({ id, label, icon: Icon, action }) => (
        <button
          key={id}
          type="button"
          onClick={action}
          aria-current={section === id ? 'page' : undefined}
          className={cn(
            'flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-lg text-2xs font-medium text-muted-foreground hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            section === id && 'bg-callout-note/10 text-callout-note hover:bg-callout-note/15'
          )}
        >
          <Icon className="size-5" />
          <span>{label}</span>
        </button>
      ))}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="mt-auto rounded-md p-2 text-muted-foreground hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"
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
