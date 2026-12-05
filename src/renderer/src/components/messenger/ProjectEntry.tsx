import { ArrowRight, Folder, FolderOpen, FolderPlus, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'

type Project = ReturnType<typeof useProjectChatDirectory>['projects'][number]

export function ProjectEntry({
  projects,
  active,
  hosts,
  adding,
  onChoose,
  onAdd,
  onBack
}: {
  projects: readonly Project[]
  active?: Project
  hosts: ReadonlyMap<string, string>
  adding: boolean
  onChoose: (project: Project) => void
  onAdd: () => void
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = t('messenger.settings', 'Settings')
  return (
    <main
      data-project-entry=""
      className="scrollbar-sleek relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-background"
    >
      <div className="flex items-center justify-end gap-2 px-5 pt-3">
        {active && (
          <Button variant="ghost" size="sm" onClick={onBack}>
            {active.name}
            <ArrowRight />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={settings}
          onClick={() => useAppStore.getState().openSettingsPage()}
        >
          <Settings />
        </Button>
      </div>
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 pb-12 pt-[min(10vh,5rem)]">
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-callout-note/10 text-callout-note">
            <FolderOpen className="size-6" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t('messenger.chooseProject', 'Choose a project')}
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {t(
                'messenger.projectIntro',
                'Choose a folder for your conversations and the work your contacts do.'
              )}
            </p>
          </div>
        </div>
        <div>
          <Button onClick={onAdd} disabled={adding}>
            <FolderPlus />
            {t('messenger.openFolder', 'Open a project folder')}
          </Button>
        </div>
        {projects.length > 0 && (
          <section aria-label={t('messenger.projects', 'Projects')} className="border-t pt-4">
            <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
              {t('messenger.projects', 'Projects')}
            </h2>
            {projects.map((project) => (
              <button
                type="button"
                key={project.key}
                onClick={() => onChoose(project)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <Folder className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{project.name}</span>
                  <span
                    className="block break-all text-xs text-muted-foreground"
                    title={project.path}
                  >
                    {hosts.get(project.hostId) ?? t('bots.groups.thisComputer', 'This computer')} ·{' '}
                    {project.path}
                  </span>
                </span>
                <ArrowRight className="size-4 text-muted-foreground" />
              </button>
            ))}
          </section>
        )}
      </div>
    </main>
  )
}
