/**
 * Stable, model-readable session-memory failures (Chinese messages).
 * @module @trisetide/session-memory/errors
 */
import { HarnessError } from '@deepseek-ai/dsh-llm';
/** One typed session-memory failure. */
export class SessionMemoryError extends HarnessError {
    constructor(message, code) {
        super(message, code);
        this.name = 'SessionMemoryError';
    }
}
//# sourceMappingURL=errors.js.map