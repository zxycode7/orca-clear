import * as z from 'zod'
import { BOT_AGENTS, BotNameSchema } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BUILTIN_TEAM_PRESET_IDS } from './builtin-team-presets'

export const BotGroupPresetSlotOverrideSchema = lazyZodSchema(() =>
  z
    .object({
      slotId: z.string().min(1).max(64),
      name: BotNameSchema.optional(),
      agent: z.enum(BOT_AGENTS).optional(),
      model: z.string().trim().min(1).max(160).optional(),
      effort: z.string().trim().min(1).max(64).optional(),
      readOnly: z.boolean().optional(),
      soul: z.string().max(64_000).optional()
    })
    .strict()
)

export const BotGroupCreateFromPresetParamsSchema = lazyZodSchema(() =>
  z.object({
    clientMutationId: z.string().uuid().optional(),
    presetId: z.enum(BUILTIN_TEAM_PRESET_IDS),
    projectId: z.string().min(1),
    projectHostId: z.string().min(1).optional(),
    name: BotNameSchema.optional(),
    locale: z.enum(['zh', 'en']).optional(),
    slotOverrides: z.array(BotGroupPresetSlotOverrideSchema).max(16).optional(),
    refreshProbe: z.boolean().optional()
  })
)

export type BotGroupPresetSlotOverride = z.infer<typeof BotGroupPresetSlotOverrideSchema>
export type BotGroupCreateFromPresetParams = z.infer<typeof BotGroupCreateFromPresetParamsSchema>
