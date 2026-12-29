/**
 * Stable, model-readable bodhi-eye failures (Chinese messages).
 * @module @trisetide/bodhi-eye/errors
 */
import { HarnessError } from '@deepseek-ai/dsh-llm';
/** One typed bodhi-eye failure. */
export class SessionMemoryError extends HarnessError {
    constructor(message, code) {
        super(message, code);
        this.name = 'SessionMemoryError';
    }
}
//# sourceMappingURL=errors.js.map