import {
  CapabilitySchemas,
  type CapabilityDescriptor,
  type CapabilityId,
  type CapabilityInput,
  type CapabilityOutput,
} from './capabilities'
import { BrowserCoreError, createBrowserError } from './errors'
import { assertSchema } from './validation'

export type MaybePromise<T> = T | Promise<T>

export interface CapabilityExecutionContext {
  signal: AbortSignal
}

export interface CapabilityProvider<
  TContext extends CapabilityExecutionContext,
  TCapability extends CapabilityId = CapabilityId,
> {
  id: string
  capability: TCapability
  priority: number
  probe(context: TContext): MaybePromise<boolean>
  execute(
    input: CapabilityInput<TCapability>,
    context: TContext,
  ): MaybePromise<CapabilityOutput<TCapability>>
}

type AnyCapabilityProvider<TContext extends CapabilityExecutionContext> = {
  [K in CapabilityId]: CapabilityProvider<TContext, K>
}[CapabilityId]

interface CapabilityProviderProbe<TContext extends CapabilityExecutionContext> {
  id: string
  capability: CapabilityId
  probe(context: TContext): MaybePromise<boolean>
}

export class CapabilityNotApplicableError extends Error {
  constructor(message = 'Capability provider is not applicable') {
    super(message)
    this.name = 'CapabilityNotApplicableError'
  }
}

export class CapabilityRegistry<TContext extends CapabilityExecutionContext> {
  private readonly providers: AnyCapabilityProvider<TContext>[] = []
  private readonly providerIds = new Set<string>()

  register<K extends CapabilityId>(provider: CapabilityProvider<TContext, K>): () => void {
    if (!provider.id.trim()) {
      throw new BrowserCoreError(
        createBrowserError('INVALID_ARGUMENT', 'Capability provider id must not be empty'),
      )
    }
    if (!Number.isFinite(provider.priority)) {
      throw new BrowserCoreError(
        createBrowserError('INVALID_ARGUMENT', 'Capability provider priority must be finite'),
      )
    }
    if (this.providerIds.has(provider.id)) {
      throw new BrowserCoreError(
        createBrowserError(
          'CAPABILITY_PROVIDER_CONFLICT',
          `Capability provider "${provider.id}" is already registered`,
        ),
      )
    }

    this.providerIds.add(provider.id)
    this.providers.push(provider as AnyCapabilityProvider<TContext>)

    return () => {
      const index = this.providers.findIndex(candidate => candidate.id === provider.id)
      if (index !== -1) this.providers.splice(index, 1)
      this.providerIds.delete(provider.id)
    }
  }

  async describe(context: TContext): Promise<CapabilityDescriptor[]> {
    this.throwIfAborted(context)
    const supported = new Set<CapabilityId>()

    for (const provider of this.providers) {
      if (await this.probe(provider, context)) supported.add(provider.capability)
    }

    return [...supported].sort().map(id => ({ id, version: CapabilitySchemas[id].version }))
  }

  async invoke<K extends CapabilityId>(
    capability: K,
    input: unknown,
    context: TContext,
  ): Promise<CapabilityOutput<K>> {
    this.throwIfAborted(context)
    const contract = CapabilitySchemas[capability]
    const validatedInput = assertSchema(
      contract.input,
      input,
      `${capability} input`,
    ) as CapabilityInput<K>
    const candidates = this.providers
      .filter(provider => provider.capability === capability)
      .sort((left, right) => right.priority - left.priority) as CapabilityProvider<TContext, K>[]

    const applicable: CapabilityProvider<TContext, K>[] = []
    for (const provider of candidates) {
      if (await this.probe(provider, context)) applicable.push(provider)
    }

    while (applicable.length > 0) {
      this.throwIfAborted(context)
      const priority = applicable[0].priority
      const top = applicable.filter(provider => provider.priority === priority)
      if (top.length > 1) {
        throw new BrowserCoreError(
          createBrowserError(
            'CAPABILITY_PROVIDER_CONFLICT',
            `Multiple providers match ${capability} at priority ${priority}`,
            { details: { providers: top.map(provider => provider.id) } },
          ),
        )
      }

      const provider = applicable.shift()!
      try {
        const output = await provider.execute(validatedInput, context)
        try {
          return assertSchema(
            contract.output,
            output,
            `${capability} output`,
          ) as CapabilityOutput<K>
        } catch (error) {
          if (error instanceof BrowserCoreError && error.code === 'INVALID_ARGUMENT') {
            throw new BrowserCoreError(
              createBrowserError(
                'PROVIDER_OUTPUT_INVALID',
                `Provider "${provider.id}" returned an invalid ${capability} result`,
                { details: error.details },
              ),
              { cause: error },
            )
          }
          throw error
        }
      } catch (error) {
        if (error instanceof CapabilityNotApplicableError) continue
        if (error instanceof BrowserCoreError) throw error

        throw new BrowserCoreError(
          createBrowserError(
            'PROVIDER_FAILED',
            `Provider "${provider.id}" failed while executing ${capability}`,
          ),
          { cause: error },
        )
      }
    }

    throw new BrowserCoreError(
      createBrowserError('CAPABILITY_UNSUPPORTED', `No provider supports capability ${capability}`),
    )
  }

  private async probe(
    provider: CapabilityProviderProbe<TContext>,
    context: TContext,
  ): Promise<boolean> {
    this.throwIfAborted(context)
    try {
      return await provider.probe(context)
    } catch (error) {
      if (error instanceof BrowserCoreError) throw error
      throw new BrowserCoreError(
        createBrowserError(
          'PROVIDER_FAILED',
          `Provider "${provider.id}" failed while probing ${provider.capability}`,
        ),
        { cause: error },
      )
    }
  }

  private throwIfAborted(context: TContext): void {
    if (!context.signal.aborted) return
    throw new BrowserCoreError(
      createBrowserError('ABORTED', 'Capability execution was aborted', { retryable: true }),
    )
  }
}
