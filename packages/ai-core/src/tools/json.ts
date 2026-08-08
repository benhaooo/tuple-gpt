/**
 * JSON helpers shared by the tool modules. Internal — not re-exported from the
 * package entry.
 */

export function cloneJsonCompatible<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function deepFreezeJson<T>(value: T): T {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreezeJson(child)
  return Object.freeze(value)
}
