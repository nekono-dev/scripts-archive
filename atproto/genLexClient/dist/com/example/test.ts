/**
 * GENERATED CODE - DO NOT MODIFY
 */
import { z } from 'zod'

/**
 * com.example.test record
 */
export const ComExampleTestMainSchema = z.object({
  text: z.string().max(280),
  createdAt: z.string().optional()
})
export type ComExampleTestMain = z.infer<typeof ComExampleTestMainSchema>
