import { Ellipsis, ListTodo, Workflow } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'

export function WorkbenchMenu() {
  const t = useTranslate()
  const view = useAppStore((s) => s.activeView)
  const pages = {
    activity: [t('appRail.activity', 'Activity'), 'openActivityPage'],
    artifacts: [t('messenger.artifacts', 'Artifacts'), 'openArtifactsPage'],
    skills: [t('messenger.skills', 'Skills'), 'openSkillsPage'],
    plugins: [t('messenger.plugins', 'Plugins'), 'openPluginsPage'],
    space: [t('messenger.space', 'Space'), 'openSpacePage'],
    mobile: [t('messenger.mobile', 'Mobile'), 'openMobilePage']
  } as const
  const activePage = Object.entries(pages).find(([key]) => key === view)
  return (
    <>
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={view === 'tasks' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => useAppStore.getState().openTaskPage())}
      >
        <ListTodo />
        {t('messenger.tasks', 'Tasks')}
      </button>
      <button
        type="button"
        className="messenger-rail-item"
        aria-current={view === 'automations' ? 'page' : undefined}
        onClick={() => navigateFromRail(() => useAppStore.getState().openAutomationsPage())}
      >
        <Workflow />
        {t('messenger.automations', 'Automations')}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="messenger-rail-item"
            aria-current={activePage ? 'page' : undefined}
          >
            <Ellipsis />
            {activePage ? activePage[1][0] : t('appRail.more', 'More')}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start">
          {Object.entries(pages).map(([key, [label, open]]) => (
            <DropdownMenuItem
              key={key}
              onSelect={() => navigateFromRail(() => useAppStore.getState()[open]())}
            >
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
