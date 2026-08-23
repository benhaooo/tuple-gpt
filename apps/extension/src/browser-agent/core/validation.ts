import type * as z from 'zod'
import { BrowserCoreError, createBrowserError } from './errors'

interface ValidationIssue {
  path: string
  message: string
}

type ValidationResult<T> =
  | { success: true; value: T }
  | { success: false; issues: ValidationIssue[] }

/**
 * Renders an issue path as a dotted string.
 *
 * The issues end up in `BrowserError.details`, which crosses the RPC boundary,
 * so the shape stays `{ path, message }[]` rather than Zod's segment array.
 */
function formatIssuePath(path: readonly PropertyKey[]): string {
  return path
    .map(segment => (typeof segment === 'number' ? `[${segment}]` : String(segment)))
    .join('.')
    .replace(/\.\[/g, '[')
}

export function validateSchema<TSchemaType extends z.ZodType>(
  schema: TSchemaType,
  value: unknown,
): ValidationResult<z.output<TSchemaType>> {
  const result = schema.safeParse(value)
  if (result.success) return { success: true, value: result.data }

  return {
    success: false,
    issues: result.error.issues.map(issue => ({
      path: formatIssuePath(issue.path),
      message: issue.message,
    })),
  }
}

export function assertSchema<TSchemaType extends z.ZodType>(
  schema: TSchemaType,
  value: unknown,
  label = 'value',
): z.output<TSchemaType> {
  const result = validateSchema(schema, value)
  if (result.success) return result.value

  throw new BrowserCoreError(
    createBrowserError('INVALID_ARGUMENT', `${label} does not match the required schema`, {
      details: {
        issues: result.issues.map(issue => ({
          path: issue.path,
          message: issue.message,
        })),
      },
    }),
  )
}
