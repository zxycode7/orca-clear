import {
  Check,
  ChevronRight,
  Copy,
  Folder,
  FolderPlus,
  Monitor,
  Package,
  Settings
} from 'lucide-react'
import { useState } from 'react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import logo from '../../../../../resources/logo.svg'
import { toast } from 'sonner'
import { CLEAR_DESKTOP_NAME } from '../../../../shared/app-lifecycle/identity/clear-desktop-distribution'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'

type Project = ReturnType<typeof useProjectChatDirectory>['projects'][number]

export function MessengerWindowBar({
  project,
  projects,
  hosts,
  adding,
  teamPackName,
  teamPackNeedsApproval = false,
  onReviewTeamPack,
  onChoose,
  onSettings,
  onAdd
}: {
  project?: Project
  projects: readonly Project[]
  hosts: ReadonlyMap<string, string>
  adding: boolean
  teamPackName?: string
  teamPackNeedsApproval?: boolean
  onReviewTeamPack?: () => void
  onChoose: (key: string) => void
  onSettings: () => void
  onAdd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  const teamPackLabel = teamPackName
    ? t('teamPack.review.openNamed', 'Review team pack · {{name}}', { name: teamPackName })
    : t('teamPack.review.openAction', 'Review .orca-team pack')
  const location = (p: Project) =>
    `${hosts.get(p.hostId) ?? t('bots.groups.thisComputer', 'This computer')} · ${p.path}`
  const copy = async () => {
    if (!project) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(project.path)
      setCopied(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }
  return (
    <header data-has-project={project ? true : undefined} className="titlebar messenger-window-bar">
      <span className="messenger-product-name">
        <img src={logo} alt="" draggable={false} />
        {CLEAR_DESKTOP_NAME}
      </span>
      {project && (
        <>
          <ChevronRight aria-hidden className="messenger-breadcrumb-divider size-3.5 shrink-0" />
          <Select
            value={project.key}
            onValueChange={(key) => navigateFromRail(() => onChoose(key))}
          >
            <SelectTrigger
              surface="identity"
              size="sm"
              className="min-w-0"
              title={location(project)}
              aria-label={t('projectChats.selectProject', 'Select chat project')}
            >
              <Folder className="size-4 shrink-0 text-callout-note" />
              <SelectValue>{project.name}</SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              {projects.map((p) => (
                <SelectItem key={p.key} value={p.key}>
                  <span className="block font-medium">{p.name}</span>
                  <span className="block break-all text-xs text-muted-foreground">
                    {location(p)}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost-muted"
                size="icon-xs"
                className="@max-[660px]/messenger:hidden"
                aria-label={t('messenger.openFolder', 'Open a project folder')}
                disabled={adding}
                onClick={() => navigateFromRail(onAdd)}
              >
                <FolderPlus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('messenger.openFolder', 'Open a project folder')}</TooltipContent>
          </Tooltip>
          {onReviewTeamPack && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  className="relative"
                  aria-label={teamPackLabel}
                  onClick={() => navigateFromRail(onReviewTeamPack)}
                >
                  <Package aria-hidden="true" />
                  {teamPackNeedsApproval && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-signal-attention"
                    />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{teamPackLabel}</TooltipContent>
            </Tooltip>
          )}
          <div className="min-w-0">
            <Popover onOpenChange={() => setCopied(false)}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost-muted"
                  size="sm"
                  aria-label={t('messenger.workingFolder', 'Working folder')}
                  className="max-w-full"
                >
                  <Monitor />
                  {project.hostId !== 'local' && (
                    <span className="messenger-location-name">
                      {hosts.get(project.hostId) ?? t('bots.groups.thisComputer', 'This computer')}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="max-w-[calc(100vw-2rem)]">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{project.name}</p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {t('messenger.workingFolder', 'Working folder')}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {hosts.get(project.hostId) ?? t('bots.groups.thisComputer', 'This computer')}
                    </p>
                    <p className="mt-1 select-text break-all font-mono text-xs">{project.path}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={
                      copied
                        ? t('messenger.copied', 'Copied')
                        : t('messenger.copyPath', 'Copy folder path')
                    }
                    onClick={() => void copy()}
                  >
                    {copied ? <Check /> : <Copy />}
                  </Button>
                </div>
                {copied && (
                  <p role="status" className="mt-2 text-xs text-muted-foreground">
                    {t('messenger.copied', 'Copied')}
                  </p>
                )}
                {onReviewTeamPack && (
                  <div className="mt-3 border-t border-border pt-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="w-full justify-start"
                      onClick={() => navigateFromRail(onReviewTeamPack)}
                    >
                      <Package aria-hidden="true" />
                      <span className="truncate">{teamPackLabel}</span>
                    </Button>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </>
      )}
      {!project && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          className="ml-auto"
          aria-label={t('messenger.settings', 'Settings')}
          onClick={onSettings}
        >
          <Settings />
        </Button>
      )}
    </header>
  )
}
