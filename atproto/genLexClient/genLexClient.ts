#!/usr/bin/env npx tsx
// Lexicon code generator - Zod schemas + Fetch xrpc clients
// NO external dependencies (Cloudflare Workers compatible)
// Generates: Zod schemas for validation + Fetch-based xrpc client functions

import * as fs from "fs"
import * as path from "path"

// Simplified type definitions for lexicon schema
interface StringSchema {
    type: "string"
    description?: string
    format?: string
    maxLength?: number
    minLength?: number
    maxGraphemes?: number
    enum?: string[]
}

interface NumberSchema {
    type: "number" | "integer"
    description?: string
    minimum?: number
    maximum?: number
}

interface BooleanSchema {
    type: "boolean"
    description?: string
}

interface ObjectSchema {
    type: "object"
    description?: string
    properties?: Record<string, LexiconSchema>
    required?: string[]
    additionalProperties?: boolean | LexiconSchema
}

interface ArraySchema {
    type: "array"
    description?: string
    items: LexiconSchema
    maxLength?: number
    minLength?: number
}

interface RefSchema {
    type: "ref"
    ref: string
    description?: string
}

interface UnionSchema {
    type: "union"
    refs: string[]
    closed?: boolean
    description?: string
}

interface BlobSchema {
    type: "blob"
    description?: string
    maxSize?: number
}

interface CidLinkSchema {
    type: "cidLink"
    description?: string
}

type LexiconSchema =
    | StringSchema
    | NumberSchema
    | BooleanSchema
    | ObjectSchema
    | ArraySchema
    | RefSchema
    | UnionSchema
    | BlobSchema
    | CidLinkSchema

interface RecordDef {
    type: "record"
    key?: string
    record: ObjectSchema
    description?: string
}

interface ProcedureDef {
    type: "procedure"
    description?: string
    input?: { encoding: string; schema: LexiconSchema }
    output?: { encoding: string; schema: LexiconSchema }
    errors?: Array<{ name: string }>
}

interface QueryDef {
    type: "query"
    description?: string
    parameters?: ObjectSchema
    output?: { encoding: string; schema: LexiconSchema }
    errors?: Array<{ name: string }>
}

type LexiconDef = RecordDef | ProcedureDef | QueryDef | LexiconSchema

interface Lexicon {
    lexicon: number
    id: string
    defs: Record<string, LexiconDef>
}

// ============================================================================
// Utilities
// ============================================================================

function toPascalCase(str: string): string {
    return str
        .split(/[._-]/)
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join("")
}

function parseRef(ref: string): { nsid: string; def: string } {
    if (ref.includes("#")) {
        const [nsid, def] = ref.split("#")
        return { nsid, def }
    }
    return { nsid: ref, def: "" }
}

function refToTypeName(ref: string): string {
    const { nsid, def } = parseRef(ref)
    if (def && def !== "main") {
        return `${toPascalCase(nsid)}${toPascalCase(def)}`
    }
    // For NSID-only references or main, use Main
    return `${toPascalCase(nsid)}Main`
}

// ============================================================================
// Generation Context
// ============================================================================

class GenerationContext {
    private lexicons: Map<string, Lexicon>
    private fileRefs: Map<string, Set<string>> // nsid -> set of refs

    constructor(lexicons: Lexicon[]) {
        this.lexicons = new Map()
        this.fileRefs = new Map()

        for (const lex of lexicons) {
            this.lexicons.set(lex.id, lex)
        }
    }

    getLexicon(id: string): Lexicon | undefined {
        return this.lexicons.get(id)
    }

    startFile(nsid: string): void {
        this.fileRefs.set(nsid, new Set())
    }

    addTypeRef(currentNsid: string, ref: string): void {
        // Normalize local refs (e.g., "#entity" -> "app.bsky.feed.post#entity")
        const normalizedRef = ref.startsWith("#") ? `${currentNsid}${ref}` : ref
        const refs = this.fileRefs.get(currentNsid)
        if (refs) {
            refs.add(normalizedRef)
        }
    }

    getFileRefs(nsid: string): Set<string> {
        return this.fileRefs.get(nsid) || new Set()
    }
}

// ============================================================================
// Zod Schema Generation
// ============================================================================

function generateZodSchema(
    schema: LexiconSchema,
    currentNsid: string,
    ctx: GenerationContext,
): string {
    if (!schema) return "z.unknown()"

    if (schema.type === "string") {
        let zodType = "z.string()"
        if ((schema as StringSchema).maxLength) {
            zodType += `.max(${(schema as StringSchema).maxLength})`
        }
        if ((schema as StringSchema).minLength) {
            zodType += `.min(${(schema as StringSchema).minLength})`
        }
        if ((schema as StringSchema).enum) {
            const values = (schema as StringSchema)
                .enum!.map(v => `"${v}"`)
                .join(", ")
            zodType = `z.enum([${values}])`
        }
        return zodType
    }

    if (schema.type === "number" || schema.type === "integer") {
        let zodType =
            schema.type === "integer" ? "z.number().int()" : "z.number()"
        if ((schema as NumberSchema).minimum !== undefined) {
            zodType += `.min(${(schema as NumberSchema).minimum})`
        }
        if ((schema as NumberSchema).maximum !== undefined) {
            zodType += `.max(${(schema as NumberSchema).maximum})`
        }
        return zodType
    }

    if (schema.type === "boolean") {
        return "z.boolean()"
    }

    if (schema.type === "array") {
        const itemSchema = generateZodSchema(
            (schema as ArraySchema).items,
            currentNsid,
            ctx,
        )
        let zodType = `z.array(${itemSchema})`
        if ((schema as ArraySchema).maxLength) {
            zodType += `.max(${(schema as ArraySchema).maxLength})`
        }
        return zodType
    }

    if (schema.type === "object") {
        const objSchema = schema as ObjectSchema
        const props = Object.entries(objSchema.properties || {})
            .map(([key, val]) => {
                const zodVal = generateZodSchema(val, currentNsid, ctx)
                const required = objSchema.required?.includes(key)
                return `  ${key}: ${zodVal}${required ? "" : ".optional()"}`
            })
            .join(",\n")

        return `z.object({
${props}
})`
    }

    if (schema.type === "ref") {
        const ref = (schema as RefSchema).ref
        const normalizedRef = ref.startsWith("#") ? `${currentNsid}${ref}` : ref
        ctx.addTypeRef(currentNsid, ref)
        const { nsid: refNsid, def: refDef } = parseRef(normalizedRef)

        const typeName = refToTypeName(normalizedRef)

        // Always wrap in lazy() to handle circular dependencies
        if (refNsid !== currentNsid) {
            // External reference - wrap in lazy
            return `z.lazy(() => ${toPascalCase(refNsid)}.${typeName}Schema)`
        }

        // Internal reference - wrap in lazy for circular refs
        return `z.lazy(() => ${typeName}Schema)`
    }

    if (schema.type === "union") {
        const unionSchema = schema as UnionSchema
        const schemas = unionSchema.refs.map(ref => {
            const normalizedRef = ref.startsWith("#")
                ? `${currentNsid}${ref}`
                : ref
            ctx.addTypeRef(currentNsid, ref)
            const { nsid: refNsid, def: refDef } = parseRef(normalizedRef)

            const typeName = refToTypeName(normalizedRef)

            // Always wrap in lazy() to handle circular dependencies
            if (refNsid !== currentNsid) {
                // External reference - wrap in lazy
                return `z.lazy(() => ${toPascalCase(refNsid)}.${typeName}Schema)`
            }

            // Internal reference - wrap in lazy for circular refs
            return `z.lazy(() => ${typeName}Schema)`
        })

        if (unionSchema.closed) {
            return `z.union([${schemas.join(", ")}])`
        } else {
            return `z.union([${schemas.join(", ")}, z.object({ $type: z.string() }).passthrough()])`
        }
    }

    if (schema.type === "blob") {
        return "z.instanceof(Uint8Array)"
    }

    if (schema.type === "cidLink") {
        return "z.string()"
    }

    return "z.unknown()"
}

// ============================================================================
// Helper: Collect references for dependency tracking
// ============================================================================

function collectRefDeps(
    schema: LexiconSchema,
    currentNsid: string,
    deps: Set<string>,
): void {
    if (!schema) return

    if (schema.type === "array") {
        collectRefDeps((schema as ArraySchema).items, currentNsid, deps)
    } else if (schema.type === "object") {
        for (const prop of Object.values(
            (schema as ObjectSchema).properties || {},
        )) {
            collectRefDeps(prop, currentNsid, deps)
        }
    } else if (schema.type === "ref") {
        const ref = (schema as RefSchema).ref
        const normalizedRef = ref.startsWith("#") ? `${currentNsid}${ref}` : ref
        const { nsid: refNsid } = parseRef(normalizedRef)

        if (refNsid === currentNsid) {
            const depTypeName = refToTypeName(normalizedRef)
            deps.add(depTypeName)
        }
    } else if (schema.type === "union") {
        for (const ref of (schema as UnionSchema).refs) {
            const normalizedRef = ref.startsWith("#")
                ? `${currentNsid}${ref}`
                : ref
            const { nsid: refNsid } = parseRef(normalizedRef)

            if (refNsid === currentNsid) {
                const depTypeName = refToTypeName(normalizedRef)
                deps.add(depTypeName)
            }
        }
    }
}

// ============================================================================
// File Generation
// ============================================================================

function generateSchemasFile(
    lexicon: Lexicon,
    outputDir: string,
    ctx: GenerationContext,
): void {
    const nsidParts = lexicon.id.split(".")
    const fileName = nsidParts[nsidParts.length - 1]
    const dirPath = path.join(outputDir, ...nsidParts.slice(0, -1))

    fs.mkdirSync(dirPath, { recursive: true })
    ctx.startFile(lexicon.id)

    // Collect all references first
    for (const [defName, def] of Object.entries(lexicon.defs)) {
        if (def.type === "record") {
            collectRefsFromSchema((def as RecordDef).record, lexicon.id, ctx)
        } else if (def.type === "procedure") {
            const procDef = def as ProcedureDef
            if (procDef.input?.schema) {
                collectRefsFromSchema(procDef.input.schema, lexicon.id, ctx)
            }
            if (procDef.output?.schema) {
                collectRefsFromSchema(procDef.output.schema, lexicon.id, ctx)
            }
        } else if (def.type === "query") {
            const queryDef = def as QueryDef
            if (queryDef.output?.schema) {
                collectRefsFromSchema(queryDef.output.schema, lexicon.id, ctx)
            }
        } else {
            collectRefsFromSchema(def as LexiconSchema, lexicon.id, ctx)
        }
    }

    // Build imports
    let imports = `/**
 * GENERATED CODE - DO NOT MODIFY
 */
import { z } from 'zod'
`

    // Add imports for external schema references
    const refs = ctx.getFileRefs(lexicon.id)
    const externalRefs = new Set<string>()

    for (const ref of refs) {
        const { nsid: refNsid } = parseRef(ref)
        if (refNsid !== lexicon.id && refNsid) {
            externalRefs.add(refNsid)
        }
    }

    for (const refNsid of Array.from(externalRefs).sort()) {
        const parts = refNsid.split(".")
        const relPath = "../".repeat(nsidParts.length - 1) + parts.join("/")
        imports += `import * as ${toPascalCase(refNsid)} from '${relPath}.ts'\n`
    }

    // Build code body - declarations first, then lazy definitions
    let codeBody = ""

    // Collect all internal references for topological sort
    const defDeps: Map<string, Set<string>> = new Map()
    for (const [defName, def] of Object.entries(lexicon.defs)) {
        const typeName =
            defName === "main"
                ? `${toPascalCase(lexicon.id)}Main`
                : `${toPascalCase(lexicon.id)}${toPascalCase(defName)}`
        defDeps.set(typeName, new Set())

        // Collect deps
        if (def.type === "record") {
            collectRefDeps(
                (def as RecordDef).record,
                lexicon.id,
                defDeps.get(typeName)!,
            )
        } else if (def.type !== "procedure" && def.type !== "query") {
            collectRefDeps(
                def as LexiconSchema,
                lexicon.id,
                defDeps.get(typeName)!,
            )
        }
    }

    // Topological sort
    const sorted: string[] = []
    const visited: Set<string> = new Set()

    function topologicalSort(typeName: string) {
        if (visited.has(typeName)) return
        visited.add(typeName)

        for (const dep of defDeps.get(typeName) || []) {
            topologicalSort(dep)
        }
        sorted.push(typeName)
    }

    for (const typeName of defDeps.keys()) {
        topologicalSort(typeName)
    }

    // Generate schemas in sorted order
    for (const typeName of sorted) {
        // Find the original definition
        let found = false
        for (const [defName, def] of Object.entries(lexicon.defs)) {
            const checkTypeName =
                defName === "main"
                    ? `${toPascalCase(lexicon.id)}Main`
                    : `${toPascalCase(lexicon.id)}${toPascalCase(defName)}`

            if (checkTypeName === typeName) {
                if (def.type === "record") {
                    const schema = generateZodSchema(
                        (def as RecordDef).record,
                        lexicon.id,
                        ctx,
                    )
                    codeBody += `
/**
 * ${lexicon.id} record
 */
export const ${typeName}Schema = ${schema}
export type ${typeName} = z.infer<typeof ${typeName}Schema>
`
                } else if (def.type !== "procedure" && def.type !== "query") {
                    const schema = generateZodSchema(
                        def as LexiconSchema,
                        lexicon.id,
                        ctx,
                    )
                    codeBody += `
/**
 * ${lexicon.id}#${defName}
 */
export const ${typeName}Schema = ${schema}
export type ${typeName} = z.infer<typeof ${typeName}Schema>
`
                }
                found = true
                break
            }
        }
    }

    const exportBaseName = nsidParts[nsidParts.length - 1]

    // Generate xrpc client functions for procedures/queries
    for (const [defName, def] of Object.entries(lexicon.defs)) {
        if (def.type === "procedure") {
            const procDef = def as ProcedureDef
            const fnName = toPascalCase(defName)
            const exportName =
                defName === "main"
                    ? exportBaseName
                    : `${exportBaseName}${toPascalCase(defName)}`
            const inputTypeName = `${toPascalCase(lexicon.id)}${toPascalCase(defName)}Input`
            const outputTypeName = `${toPascalCase(lexicon.id)}${toPascalCase(defName)}Output`

            let inputSchemaCode = "z.unknown()"
            let outputSchemaCode = "z.unknown()"

            if (procDef.input?.schema) {
                inputSchemaCode = generateZodSchema(
                    procDef.input.schema,
                    lexicon.id,
                    ctx,
                )
            }
            if (procDef.output?.schema) {
                outputSchemaCode = generateZodSchema(
                    procDef.output.schema,
                    lexicon.id,
                    ctx,
                )
            }

            codeBody += `
export const ${inputTypeName}Schema = ${inputSchemaCode}
export type ${inputTypeName} = z.infer<typeof ${inputTypeName}Schema>
export const ${outputTypeName}Schema = ${outputSchemaCode}
export type ${outputTypeName} = z.infer<typeof ${outputTypeName}Schema>
`

            codeBody += `
/**
 * Procedure: ${lexicon.id}#${defName}
 */
export async function call${fnName}(
  baseUrl: string,
    input: ${inputTypeName},
  token?: string,
): Promise<${outputTypeName}> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) headers['Authorization'] = 'Bearer ' + token
  const response = await fetch(\`\${baseUrl}/xrpc/${lexicon.id}\`, {
    method: 'POST',
        headers,
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(\`xrpc error: \${response.status}\`)
  return response.json()
}
export { call${fnName} as ${exportName} }
`
        } else if (def.type === "query") {
            const queryDef = def as QueryDef
            const fnName = toPascalCase(defName)
            const exportName =
                defName === "main"
                    ? exportBaseName
                    : `${exportBaseName}${toPascalCase(defName)}`
            const outputTypeName = `${toPascalCase(lexicon.id)}${toPascalCase(defName)}Output`

            let outputSchemaCode = "z.unknown()"

            if (queryDef.output?.schema) {
                outputSchemaCode = generateZodSchema(
                    queryDef.output.schema,
                    lexicon.id,
                    ctx,
                )
            }

            codeBody += `
export const ${outputTypeName}Schema = ${outputSchemaCode}
export type ${outputTypeName} = z.infer<typeof ${outputTypeName}Schema>
`

            codeBody += `
/**
 * Query: ${lexicon.id}#${defName}
 */
export async function call${fnName}(
  baseUrl: string,
  params?: Record<string, any>,
  token?: string,
): Promise<${outputTypeName}> {
  const query = new URLSearchParams()
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      query.set(k, String(v))
    }
  }
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = 'Bearer ' + token
  const response = await fetch(\`\${baseUrl}/xrpc/${lexicon.id}?\${query}\`, {
    method: 'GET',
        headers,
  })
  if (!response.ok) throw new Error(\`xrpc error: \${response.status}\`)
  return response.json()
}
export { call${fnName} as ${exportName} }
`
        }
    }

    const fullCode = imports + codeBody

    const filePath = path.join(dirPath, `${fileName}.ts`)
    fs.writeFileSync(filePath, fullCode)
    console.log(`Generated: ${nsidParts.join("/")}/${fileName}.ts`)
}

function collectRefsFromSchema(
    schema: LexiconSchema,
    currentNsid: string,
    ctx: GenerationContext,
): void {
    if (!schema) return

    if (schema.type === "array") {
        collectRefsFromSchema((schema as ArraySchema).items, currentNsid, ctx)
    }

    if (schema.type === "object") {
        for (const val of Object.values(
            (schema as ObjectSchema).properties || {},
        )) {
            collectRefsFromSchema(val, currentNsid, ctx)
        }
    }

    if (schema.type === "ref") {
        ctx.addTypeRef(currentNsid, (schema as RefSchema).ref)
    }

    if (schema.type === "union") {
        for (const ref of (schema as UnionSchema).refs) {
            ctx.addTypeRef(currentNsid, ref)
        }
    }
}

// ============================================================================
// Main
// ============================================================================

async function main() {
    const args = process.argv.slice(2)
    if (args.length < 2) {
        console.error(
            "Usage: gen-lexicon-v4.ts <outputDir> <lexicon.json> [lexicon.json ...]",
        )
        process.exit(1)
    }

    const outputDir = args[0]
    const lexiconFiles = args.slice(1)

    console.log("Generating lexicon code (v4 - Zod + Fetch xrpc)...")
    console.log(`Generating code to: ${outputDir}`)
    console.log(`Processing ${lexiconFiles.length} lexicon files...`)

    // Load all lexicons
    const lexicons: Lexicon[] = []
    for (const file of lexiconFiles) {
        const content = fs.readFileSync(file, "utf-8")
        const lexicon = JSON.parse(content) as Lexicon
        lexicons.push(lexicon)
    }

    const ctx = new GenerationContext(lexicons)

    // Generate schemas
    for (const lexicon of lexicons) {
        console.log(`\nProcessing: ${lexicon.id}`)
        generateSchemasFile(lexicon, outputDir, ctx)
    }

    console.log("\n✅ Code generation completed!")
}

main().catch(console.error)
