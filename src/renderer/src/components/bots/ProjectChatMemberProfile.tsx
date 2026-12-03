import { useId } from 'react'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotAgentLaunchPicker, type BotAgentSetup } from './BotAgentLaunchPicker'
import { useBotAgentMenu } from './use-bot-agent-choices'

function agentSupportsReadOnly(agent: BotAgentSetup['agent']): boolean {
  return agent === 'claude' || agent === 'codex'
}

export type MemberProfileDraft = {
  soul?: string
  readOnly?: boolean
  agent?: BotAgentSetup['agent']
  launch?: BotAgentSetup['launch'] | null
  permissionMode?: BotAgentSetup['permissionMode'] | null
}

export function ProjectChatMemberProfile({
  bot,
  saved,
  draft,
  disabled,
  onChange
}: {
  bot: Bot
  saved?: BotGroup['members'][number]['profile']
  draft: MemberProfileDraft
  disabled: boolean
  onChange: (next: MemberProfileDraft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const soulId = useId()
  const readOnlyId = useId()
  const agent = draft.agent ?? saved?.agent ?? bot.agent
  const menu = useBotAgentMenu(bot.hostId, true, agent)
  const launch = draft.launch === undefined ? (saved ? saved.launch : bot.launch) : draft.launch
  const permissionMode =
    draft.permissionMode === undefined
      ? saved
        ? saved.permissionMode
        : bot.permissionMode
      : draft.permissionMode
  return (
    <div className="grid gap-2 rounded-md border p-3">
      <Label htmlFor={soulId}>
        {t('projectChats.memberSoul', '{{name}}’s role in this chat', { name: bot.name })}
      </Label>
      <Textarea
        id={soulId}
        maxLength={64000}
        disabled={disabled}
        value={draft.soul ?? saved?.soul ?? ''}
        placeholder={
          saved || draft.soul !== undefined
            ? undefined
            : t('projectChats.templateSoul', 'Use the bot’s current SOUL.md')
        }
        onChange={(event) => onChange({ ...draft, soul: event.target.value })}
      />
      <div className="flex items-center gap-2">
        <Checkbox
          id={readOnlyId}
          disabled={disabled || !agentSupportsReadOnly(agent)}
          checked={draft.readOnly ?? saved?.readOnly ?? false}
          onCheckedChange={(value) => onChange({ ...draft, readOnly: value === true })}
        />
        <Label htmlFor={readOnlyId}>{t('projectChats.readOnly', 'Read-only tools')}</Label>
      </div>
      <BotAgentLaunchPicker
        model={menu.model}
        choices={menu.choices}
        value={{ agent, launch: launch ?? undefined, permissionMode: permissionMode ?? undefined }}
        worktreeId={folderWorkspaceKey(bot.folderWorkspaceId)}
        disabled={disabled}
        onChange={(setup) =>
          onChange({
            ...draft,
            agent: setup.agent,
            ...(!agentSupportsReadOnly(setup.agent) && { readOnly: false }),
            launch: setup.launch ?? null,
            permissionMode: setup.permissionMode ?? null
          })
        }
      />
    </div>
  )
}
