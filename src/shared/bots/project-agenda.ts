import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const participant = lazyZodSchema(() =>
  z.object({ id: z.string(), name: z.string(), session: z.string() })
)
export const ProjectAgendaSchema = lazyZodSchema(() =>
  z.object({
    title: z.string(),
    summary: z.string().optional(),
    lead: participant,
    phase: z.enum(['draft', 'working', 'review', 'delivered', 'decision']),
    round: z.number().int().nonnegative(),
    firstReview: z.string().optional(),
    decisionReason: z.enum(['member', 'dependency', 'review', 'limit']).optional(),
    reviewReply: z.string().optional(),
    reviewId: z.string().optional(),
    items: z
      .array(
        z.object({
          id: z.string().optional(),
          owner: participant,
          task: z.string(),
          accept: z.string(),
          after: z.array(z.number().int().positive()).optional(),
          evidence: z.string().optional(),
          priorReceipt: z.string().optional(),
          dispatch: z.string().optional(),
          receipt: z.string().optional(),
          reported: z.boolean().optional(),
          failed: z.boolean().optional(),
          blocker: z.string().optional()
        })
      )
      .transform((items) => items.map((item, i) => ({ ...item, id: item.id ?? `item-${i + 1}` })))
  })
)
export type ProjectAgenda = z.infer<typeof ProjectAgendaSchema>
export type RoomAgenda = { id: string; operationId?: string; agenda: ProjectAgenda }

export function agendaProgress(plan: ProjectAgenda) {
  const reported = plan.items.filter((item) => item.reported).length
  const assigned = plan.items.filter((item) => item.dispatch && !item.reported)
  return { reported, assigned, total: plan.items.length }
}

export function currentRoomAgenda(entries: readonly RoomAgenda[] | undefined) {
  return entries?.find((entry) => entry.agenda.phase !== 'delivered') ?? entries?.[0]
}
