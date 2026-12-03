import { useTranslate } from '@/i18n/use-translate'
import { useState } from 'react'
import { NativeChatApprovalCard } from '../native-chat/prompts/NativeChatApprovalCard'
import { NativeChatStructuredQuestionCard } from '../native-chat/prompts/NativeChatStructuredQuestionCard'
import { chatApprovalFromJournal } from '../../../../shared/native-chat/input/native-chat-interactive-prompt'
import { agentSessionPromptQuestions } from '../../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { useStructuredPromptResponseHold } from '../native-chat/prompts/use-structured-prompt-response-hold'
import type { BotGroupSession } from './BotGroupSessionReader'
import type { BotGroupSessionReaderRef } from '../../../../shared/bots/project-chat-readers'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { useBots } from '@/lib/bot-catalog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function BotGroupApprovalDock({
  group,
  readers,
  sessions
}: {
  group: Pick<BotGroup, 'hostId'>
  readers: readonly BotGroupSessionReaderRef[]
  sessions: ReadonlyMap<string, BotGroupSession>
}): React.JSX.Element | null {
  const t = useTranslate()
  const bots = useBots()
  // Ids are random per host; the room's members are its own host's bots.
  const memberName = (botId: string): string | undefined =>
    bots.find((bot) => bot.id === botId && bot.hostId === group.hostId)?.name
  const waiting = readers.filter(
    (reader) => reader.canAct && sessions.get(reader.sessionId)?.prompts.length
  )
  const [selected, setSelected] = useState<string | null>(null)
  const member = waiting.find((member) => member.sessionId === selected) ?? waiting[0]
  const session = member && sessions.get(member.sessionId)
  if (!member || !session) {
    return null
  }
  return (
    <div
      className={
        session.prompts[0]?.body.kind === 'question' ? 'flex min-h-0 shrink flex-col' : undefined
      }
    >
      {waiting.length > 1 ? (
        <div className="mx-auto w-full max-w-3xl shrink-0 px-4">
          <Select value={member.sessionId} onValueChange={setSelected}>
            <SelectTrigger className="h-8 w-fit">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {waiting.map((member) => (
                <SelectItem key={member.sessionId} value={member.sessionId}>
                  {memberName(member.botId)} {t('bots.groups.needsYou', '· Needs you')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-3xl shrink-0 px-4 text-xs text-chat-foreground-faint">
          {memberName(member.botId)} {t('bots.groups.needsYou', '· Needs you')}
        </div>
      )}
      <Request key={member.sessionId} session={session} />
    </div>
  )
}
function Request({ session }: { session: BotGroupSession }): React.JSX.Element | null {
  const hold = useStructuredPromptResponseHold(session.respond)
  const prompt = session.prompts[0]
  if (!prompt) {
    return null
  }
  const cancel = () => {
    void session.cancel(session.turnId ?? undefined, {
      itemId: prompt.itemId,
      expectedRevision: prompt.revision
    })
  }
  if (prompt.body.kind === 'approval') {
    return (
      <NativeChatApprovalCard
        approval={chatApprovalFromJournal(prompt.body)}
        onChoose={(optionId) => void hold.respond(prompt, { kind: 'option', optionId })}
        isSubmitting={hold.holds(prompt)}
        onCancel={cancel}
        shouldFocus={false}
      />
    )
  }
  if (prompt.body.kind === 'question') {
    return (
      <NativeChatStructuredQuestionCard
        questions={agentSessionPromptQuestions(prompt.body)}
        onAnswer={(response) => void hold.respond(prompt, response)}
        isSubmitting={hold.holds(prompt)}
        onCancel={cancel}
        shouldFocus={false}
      />
    )
  }
  return null
}
