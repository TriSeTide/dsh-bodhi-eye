/**
 * Stable, model-readable bodhi-eye failures (Chinese messages).
 * @module @trisetide/bodhi-eye/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'

/** Closed error codes thrown by the bodhi-eye plugin. */
export type SessionMemoryErrorCode =
  | 'SESSION_MEMORY_INVALID_CONFIG'
  | 'SESSION_MEMORY_UNAUTHORIZED'
  | 'SESSION_MEMORY_SESSION_NOT_FOUND'
  | 'SESSION_MEMORY_INVALID_ARGS'
  | 'SESSION_MEMORY_STORE_FAILED'
  | 'SESSION_MEMORY_SUMMARY_FAILED'
  | 'SESSION_MEMORY_MISSING_AGENT'

/** One typed bodhi-eye failure. */
export class SessionMemoryError extends HarnessError {
  declare readonly code: SessionMemoryErrorCode

  constructor(message: string, code: SessionMemoryErrorCode) {
    super(message, code)
    this.name = 'SessionMemoryError'
  }
}
