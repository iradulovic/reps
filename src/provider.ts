import type { ProviderStatus } from './types.ts'

/** An AI provider. Each one runs the official CLI the user is already signed in to. */
export interface Provider {
  status(): Promise<ProviderStatus>
  /** Returns an answer matching the JSON schema, or throws an HttpError. */
  ask<T>(request: { system: string; prompt: string; schema: object; timeout?: number }): Promise<T>
}
