import type { Static, TSchema } from '@sinclair/typebox'
import { Value } from '@sinclair/typebox/value'
import { BrowserCoreError, createBrowserError } from './errors'

export interface ValidationIssue {
  path: string
  message: string
}

export type ValidationResult<T> =
  | { success: true; value: T }
  | { success: false; issues: ValidationIssue[] }

export function validateSchema<TSchemaType extends TSchema>(
  schema: TSchemaType,
  value: unknown,
): ValidationResult<Static<TSchemaType>> {
  if (Value.Check(schema, value)) {
    return { success: true, value: value as Static<TSchemaType> }
  }

  return {
    success: false,
    issues: [...Value.Errors(schema, value)].map(error => ({
      path: error.path,
      message: error.message,
    })),
  }
}

export function assertSchema<TSchemaType extends TSchema>(
  schema: TSchemaType,
  value: unknown,
  label = 'value',
): Static<TSchemaType> {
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
