import { useState } from 'react'
import { ArrowLeft, ChevronRight, FolderOpen, Loader2, Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { MessengerSearch, navigateMessengerResults } from './MessengerSearch'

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
  const locale = useIntlLocale()
  const [query, setQuery] = useState('')
  const searchText = (value: string) => value.toLocaleLowerCase(locale).replaceAll('\\', '/')
  const needle = searchText(query.trim())
  const matches = projects.filter((p) =>
    [p.name, p.path, hosts.get(p.hostId)].some((s) => s && searchText(s).includes(needle))
  )
  return (
    <main
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !query && active) {
          event.preventDefault()
          onBack()
        }
      }}
      data-project-entry=""
      data-messenger-directory=""
      className="messenger-projects-canvas scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
    >
      <div className="messenger-project-library mx-auto w-full max-w-3xl px-5 pb-12 sm:px-8">
        {active && (
          <Button variant="ghost-muted" size="sm" className="mb-4" onClick={onBack}>
            <ArrowLeft />
            {active.name}
          </Button>
        )}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {t('messenger.chooseProject', 'Choose a project')}
            </h1>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
              {t(
                'messenger.projectIntro',
                'Choose a folder for your conversations and the work your contacts do.'
              )}
            </p>
          </div>
          <Button variant="messenger-primary" disabled={adding} onClick={onAdd}>
            {adding ? <Loader2 className="animate-spin" /> : <FolderOpen />}
            {t('messenger.openFolder', 'Open a project folder')}
          </Button>
        </header>
        {projects.length > 0 && (
          <section
            aria-label={t('messenger.projects', 'Projects')}
            className="messenger-project-cards mt-7 overflow-hidden rounded-xl border border-border bg-card shadow-xs"
          >
            <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/35 px-4 py-2.5 sm:px-5">
              <div className="mr-auto flex items-center gap-2">
                <h2 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t('messenger.savedFolders', 'Project folders')}
                </h2>
                <span className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-2xs leading-none tabular-nums text-muted-foreground">
                  {matches.length}
                </span>
              </div>
              <div className="min-w-0 basis-56">
                <MessengerSearch
                  value={query}
                  onChange={setQuery}
                  label={t('messenger.findProject', 'Search name or path')}
                />
              </div>
            </div>
            <div
              className="divide-y divide-border/70 p-1.5 sm:p-2"
              onKeyDown={navigateMessengerResults}
            >
              {matches.map((p) => (
                <button
                  type="button"
                  key={p.key}
                  data-messenger-result={p.key}
                  onClick={() => onChoose(p)}
                  className="messenger-project-row group/project flex w-full items-center gap-3 rounded-lg px-2.5 py-3 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <RepoIconGlyph
                    repoIcon={p.icon ?? { type: 'letters', text: Array.from(p.name)[0] ?? '·' }}
                    color={p.color}
                    className="size-10 shrink-0"
                    iconClassName="size-10"
                  />
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm font-semibold tracking-tight text-foreground">
                      {p.name}
                    </strong>
                    <span
                      className="mt-0.5 block truncate font-mono text-2xs text-muted-foreground"
                      title={p.path}
                    >
                      {p.path}
                    </span>
                  </span>
                  <span className="messenger-project-host shrink-0 items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-0.5 font-mono text-2xs text-muted-foreground">
                    <Monitor aria-hidden="true" className="size-3" />
                    {hosts.get(p.hostId) ?? t('bots.groups.thisComputer', 'This computer')}
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground/70 group-hover/project:text-foreground"
                  />
                </button>
              ))}
              {!matches.length && (
                <p className="p-6 text-center text-sm text-muted-foreground">
                  {t('messenger.noMatches', 'No matches')}
                </p>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  )
}
