import { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import type { ProjectTeamPackState } from './use-project-team-pack'

const Members = lazyWithRetry(() =>
  import('@/components/bots/ProjectChatMembersDialog').then((m) => ({
    default: m.ProjectChatMembersDialog
  }))
)
const NewContact = lazyWithRetry(() =>
  import('@/components/bots/NewBotDialog').then((m) => ({ default: m.NewBotDialog }))
)
const TeamPackReview = lazyWithRetry(() =>
  import('./TeamPackReviewDialog').then((m) => ({ default: m.TeamPackReviewDialog }))
)

type Project = ReturnType<typeof useProjectChatDirectory>['projects'][number]

export function MessengerDialogs({
  project,
  creating,
  invite,
  teamPack,
  onCloseCreating,
  onRoomCreated,
  onContactCreated
}: {
  project: Project
  creating: 'direct' | 'task' | 'contact' | null
  invite: { id: string; agent?: BotAgent; draft?: string } | null
  teamPack: ProjectTeamPackState
  onCloseCreating: () => void
  onRoomCreated: () => void
  onContactCreated: (bot: Bot) => void
}): React.JSX.Element {
  return (
    <Suspense fallback={null}>
      {(creating === 'direct' || creating === 'task') && (
        <Members
          key={project.key}
          project={project}
          kind={creating}
          initialContact={invite ?? undefined}
          onClose={onCloseCreating}
          onCreated={onRoomCreated}
        />
      )}
      {creating === 'contact' && (
        <NewContact
          open
          takingOver
          openHomeAfterCreate={false}
          hosts={[project.hostId]}
          onOpenChange={(next) => {
            if (!next) {
              onCloseCreating()
            }
          }}
          onCreated={onContactCreated}
        />
      )}
      {teamPack.open && teamPack.report && (
        <TeamPackReview
          open={teamPack.open}
          report={teamPack.report}
          submitting={teamPack.submitting}
          error={teamPack.error}
          onOpenChange={teamPack.setOpen}
          onApprove={teamPack.approvePack}
        />
      )}
    </Suspense>
  )
}
