/**
 * Auxiliary-LLM page summarizer using the official auxiliary model slot and
 * the LLM service. Failures throw; the service turns them into marked previews.
 * @module @trisetide/session-memory/summery
 */
import type { Context } from '@deepseek-ai/cordis';
import { type AuxiliarySlot } from '@deepseek-ai/dsh-auxiliary-model';
import type { ContextFormed } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { ResolvedConfig } from './config.ts';
import { type SessionPage } from './pages.ts';
declare module '@deepseek-ai/dsh-llm/types' {
    interface LlmRequestPurposeMap {
        'session-pages': true;
    }
    interface MessageSourceMap {
        'dsh-session-memory': {
            kind: 'dsh-session-memory';
        } & ContextFormed;
    }
}
/** Deadline error code for one page summary request. */
export declare const SESSION_MEMORY_SUMMARY_TIMEOUT_CODE = "SESSION_MEMORY_SUMMARY_TIMEOUT";
/** Model result of one page summary request. */
export interface PageSummaryResponse {
    /** Normalized summary text. */
    readonly summary: string;
    /** Exact model route when the request was answered. */
    readonly model?: string;
}
/** One page summary request. */
export interface PageSummaryRequest {
    readonly sessionId: SessionId;
    readonly sessionTitle: string;
    readonly page: SessionPage;
    readonly signal: AbortSignal;
}
/**
 * Declare the session-pages auxiliary task for this plugin lifetime.
 * @param ctx - session-memory plugin context.
 * @returns the slot handle passed to every page summary request.
 */
export declare function bindSessionPagesModel(ctx: Context): AuxiliarySlot;
/**
 * Request one page summary through the selected auxiliary model.
 * @param ctx - context exposing the registered LLM service.
 * @param slot - bound session-pages auxiliary slot.
 * @param config - resolved session-memory configuration.
 * @param request - target session, page snapshot, and cancellation.
 * @returns the summary text and exact model route.
 * @throws when input bounds, route preparation, the deadline, or an operational finish failure occurs.
 */
export declare function summarisePage(ctx: Context, slot: AuxiliarySlot, config: ResolvedConfig, request: PageSummaryRequest): Promise<PageSummaryResponse>;
//# sourceMappingURL=summery.d.ts.map