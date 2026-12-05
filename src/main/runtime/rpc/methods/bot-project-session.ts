import type { Bot } from '../../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../../shared/bots/bot-acts-for'
import { getRepoMainWorktreeId } from '../../../../shared/worktree/id'
import { registeredChatProject } from '../../../bots/bot-chat-project'
import { startBotSession } from '../../../bots/bot-chat-session'
import { InvalidArgumentError, type RpcContext } from '../core'

export async function startProjectBotSession(
  context: RpcContext,
  bot: Bot,
  projectId?: string,
  projectHostId?: string
) {
  if (!projectId) {
    throw new InvalidArgumentError('Select a registered project folder before starting a chat.')
  }
  if (
    context.structuredAgentCliSourceEvidence ||
    (context.caller?.kind === 'paired-device' && context.caller.agent)
  ) {
    throw new InvalidArgumentError('Ask the owner to start a conversation in the selected project.')
  }
  const runtime = context.runtime
  const repo = await registeredChatProject(runtime, projectId, projectHostId)
  const sessionId = await startBotSession(runtime, bot, {
    workspaceId: getRepoMainWorktreeId(repo),
    actsFor: { actsFor: [...OWNER_ACTS_FOR] }
  })
  return { sessionId }
}
