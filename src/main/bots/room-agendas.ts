import {
  ProjectAgendaSchema,
  type ProjectAgenda,
  type RoomAgenda
} from '../../shared/bots/project-agenda'
import type { BotGroupRuntime } from './bot-group-runtime'

export function roomAgendas(
  groups: BotGroupRuntime,
  groupId: string,
  threadId?: string,
  activeOnly = false
): RoomAgenda[] {
  const db = groups.runtime.getOrchestrationDb().db
  const scope = activeOnly
    ? "AND json_extract(record,'$.agenda.phase') IN ('draft','working','review')"
    : 'ORDER BY sequence DESC LIMIT 24'
  return db
    .prepare(`SELECT id, json_extract(record,'$.agenda') AS agenda, json_extract(record,'$.turns[0].operationId') AS op FROM bot_group_messages
    WHERE group_id=? AND coalesce(json_extract(record,'$.threadId'),'')=? AND json_type(record,'$.agenda')='object' ${scope}`)
    .all(groupId, threadId ?? '')
    .map((row) => ({
      id: String(row.id),
      operationId: typeof row.op === 'string' ? row.op : undefined,
      agenda: ProjectAgendaSchema.parse(JSON.parse(String(row.agenda)))
    }))
}

export function pauseRoomAgendas(
  groups: BotGroupRuntime,
  groupId: string,
  threadId: string | undefined,
  affected: (who: ProjectAgenda['lead']) => boolean
) {
  for (const { id, agenda } of roomAgendas(groups, groupId, threadId, true)) {
    if (affected(agenda.lead) || agenda.items.some((i) => !i.reported && affected(i.owner))) {
      groups.store.update({
        ...groups.store.message(id)!,
        agenda: { ...agenda, phase: 'decision', decisionReason: 'member' }
      })
    }
  }
}
