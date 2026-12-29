/**
 * Stable, model-readable session-memory failures (Chinese messages).
 * @module @trisetide/session-memory/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'

/** Closed error codes thrown by the session-memory plugin. */
export type SessionMemoryErrorCode =
  | 'SESSION_MEMORY_INVALID_CONFIG'
  | 'SESSION_MEMORY_UNAUTHORIZED'
  | 'SESSION_MEMORY_SESSION_NOT_FOUND'
  | 'SESSION_MEMORY_INVALID_ARGS'
  | 'SESSION_MEMORY_STORE_FAILED'
  | 'SESSION_MEMORY_SUMMARY_FAILED'
  | 'SESSION_MEMORY_MISSING_AGENT'

/** One typed session-memory failure. */
export class SessionMemoryError extends HarnessError {
  declare readonly code: SessionMemoryErrorCode

  constructor(message: string, code: SessionMemoryErrorCode) {
    super(message, code)
    this.name = 'SessionMemoryError'
  }
}
