/**
 * Zod-authored tool input schemas.
 *
 * Zod is the authoring format: it carries the static type that `defineTool`
 * hands to `execute`, and it validates live calls. JSON Schema stays the
 * serialization format — it is what providers receive and what
 * `ToolBindingSnapshot` persists — so every Zod schema is convertible on
 * demand via `toolInputJsonSchema`.
 */

import * as z from 'zod'
import type { CompiledToolInputValidator, JsonObject } from '../types/tool'

/**
 * `z.toJSONSchema`'s `target`. Every keyword our tool inputs use is encoded
 * identically in draft-7 and 2020-12, so this is currently a free choice; it
 * only starts to matter for tuples (`prefixItems`), reused subschemas (`$defs`),
 * or nullable unions.
 */
const TOOL_SCHEMA_DIALECT_TARGET = 'draft-2020-12' as const

export function isZodSchema(value: unknown): value is z.ZodType {
  return value instanceof z.ZodType
}

/**
 * Converts an authored Zod schema to the JSON Schema sent to providers.
 *
 * Conversion defaults are deliberate:
 * - `unrepresentable: 'throw'` (default) surfaces `.transform()`, `z.date()`,
 *   and friends at authoring time instead of letting them degrade silently on
 *   the snapshot-replay and MCP paths, which only ever see JSON Schema.
 * - `reused: 'inline'` (default) keeps `$defs`/`$ref` out of the output, since
 *   provider schema validators handle refs inconsistently.
 *
 * `$schema` is dropped. Providers receive this object as a tool's parameter
 * schema, not as a standalone document, and some of them validate against a
 * restricted keyword set that a stray `$schema` can trip.
 *
 * Caveat that no option covers: `.refine()` / `.superRefine()` are dropped
 * silently — unlike transforms, they are not classed as unrepresentable. A
 * refined input schema would therefore be enforced on the live path and ignored
 * on the MCP and replay paths, so tool inputs must not use them. See
 * `DefineToolInput.inputSchema`.
 */
export function toolInputJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(schema, {
    target: TOOL_SCHEMA_DIALECT_TARGET,
  })
  return jsonSchema as Record<string, unknown>
}

/**
 * Validates against the Zod schema itself rather than its JSON Schema
 * projection, so the value handed to `execute` is the one Zod's static type
 * describes.
 */
export function createZodToolInputValidator(schema: z.ZodType): CompiledToolInputValidator {
  return {
    validate(input) {
      const result = schema.safeParse(input)
      return result.success
        ? { success: true, value: result.data as JsonObject }
        : { success: false, error: formatZodError(result.error, input) }
    },
  }
}

/**
 * Renders issues as `path: message (received X)`, one per line.
 *
 * The message is what the model reads when it has to fix its own call, so it
 * must name the offending field and the legal values. Zod's own messages
 * already do the latter ("expected one of ..."), so this only adds the path
 * prefix and the rejected value.
 */
export function formatZodError(error: z.ZodError, input: unknown): string {
  return error.issues.map(issue => formatZodIssue(issue, input)).join('; ')
}

function formatZodIssue(issue: z.core.$ZodIssue, input: unknown): string {
  if (issue.code === 'invalid_union') return formatUnionIssue(issue, input)
  const path = formatIssuePath(issue.path)
  const received = describeReceived(issue, input)
  const detail = received ? `${issue.message} (received ${received})` : issue.message
  return path ? `${path}: ${detail}` : detail
}

/**
 * A plain union reports only "Invalid input" at the top level, which tells the
 * model nothing. The useful detail is in the per-branch `errors`, so this digs
 * it out.
 *
 * Two cases, because they need different answers:
 * - Every branch failed on the same field with a fixed set of legal values —
 *   i.e. the caller picked a variant that does not exist. Merging those values
 *   yields the message a discriminated union would have produced on its own.
 * - Otherwise the caller picked a real variant and got its fields wrong, so the
 *   branch with the fewest issues is the one it meant. Reporting just that
 *   branch beats reporting all eight.
 *
 * Needed because `z.union` cannot always be avoided: `z.discriminatedUnion`
 * rejects duplicate discriminator values, and `page.interact` has two `click`
 * variants (by element ref, by screenshot coordinates) and two `hover` ones.
 */
function formatUnionIssue(issue: z.core.$ZodIssueInvalidUnion, input: unknown): string {
  const branches = issue.errors
  if (branches.length === 0) return issue.message

  const merged = mergeBranchExpectations(branches, input)
  if (merged) return merged

  const best = branches.reduce((left, right) => (right.length < left.length ? right : left))
  return best.map(nested => formatZodIssue(nested, input)).join(', ')
}

/**
 * Detects the "no such variant" case: every branch rejected the same single
 * field against a closed value set. Returns one message naming every value the
 * union as a whole accepts there.
 */
function mergeBranchExpectations(
  branches: readonly (readonly z.core.$ZodIssue[])[],
  input: unknown,
): string | undefined {
  const values: unknown[] = []
  let path: readonly PropertyKey[] | undefined

  for (const branch of branches) {
    const discriminant = branch.find(nested => nested.code === 'invalid_value')
    if (!discriminant) return undefined

    const key = formatIssuePath(discriminant.path)
    if (path === undefined) path = discriminant.path
    else if (formatIssuePath(path) !== key) return undefined

    for (const value of discriminant.values) {
      if (!values.includes(value)) values.push(value)
    }
  }

  if (path === undefined) return undefined
  const expected = values.map(value => JSON.stringify(value)).join('|')
  const received = readPath(input, path)
  const suffix = received === undefined ? '' : ` (received ${JSON.stringify(received)})`
  const key = formatIssuePath(path)
  return `${key ? `${key}: ` : ''}Invalid option: expected one of ${expected}${suffix}`
}

function formatIssuePath(path: readonly PropertyKey[]): string {
  return path
    .map(segment => (typeof segment === 'number' ? `[${segment}]` : String(segment)))
    .join('.')
    .replace(/\.\[/g, '[')
}

/**
 * Only added where Zod's message states the expectation but not the actual
 * value. Type errors already say "received string", and unknown-key errors
 * already name the keys.
 */
function describeReceived(issue: z.core.$ZodIssue, input: unknown): string | undefined {
  if (issue.code !== 'invalid_value') return undefined
  const value = readPath(input, issue.path)
  if (value === undefined) return undefined
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

function readPath(input: unknown, path: readonly PropertyKey[]): unknown {
  let current = input
  for (const segment of path) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<PropertyKey, unknown>)[segment]
  }
  return current
}
