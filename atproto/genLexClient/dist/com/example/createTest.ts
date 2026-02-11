/**
 * GENERATED CODE - DO NOT MODIFY
 */
import { z } from 'zod'

export const ComExampleCreateTestMainInputSchema = z.object({
  repo: z.string(),
  collection: z.string(),
  test: z.unknown()
})
export type ComExampleCreateTestMainInput = z.infer<typeof ComExampleCreateTestMainInputSchema>
export const ComExampleCreateTestMainOutputSchema = z.object({
  uri: z.string(),
  cid: z.string()
})
export type ComExampleCreateTestMainOutput = z.infer<typeof ComExampleCreateTestMainOutputSchema>

/**
 * Procedure: com.example.createTest#main
 */
export async function callMain(
  baseUrl: string,
    input: ComExampleCreateTestMainInput,
  token?: string,
): Promise<ComExampleCreateTestMainOutput> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) headers['Authorization'] = 'Bearer ' + token
  const response = await fetch(`${baseUrl}/xrpc/com.example.createTest`, {
    method: 'POST',
        headers,
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(`xrpc error: ${response.status}`)
  return response.json()
}
export { callMain as createTest }
