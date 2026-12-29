/**
 * Session-memory Host service: workspace/group authorization, page directory
 * and summary queue, Chinese read/search/list operations, and compaction
 * directory construction for the system prompt.
 * @module @trisetide/session-memory/service
 */
import type { Context } from '@deepseek-ai/cordis';
import { type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools';
import { type Config, type ResolvedConfig } from './config.ts';
/** One authorized caller session identity. */
interface Caller {
    readonly id: string;
    readonly cwd: string | undefined;
}
/** Normalized tool arguments shared by the recall actions. */
export interface RecallArgs {
    readonly action?: string;
    readonly session_id?: string;
    readonly page?: number;
    readonly turn?: number;
    readonly from_page?: number;
    readonly query?: string;
}
/** Normalized tool arguments of the session list tool. */
export interface ListArgs {
    readonly page?: number;
    readonly limit?: number;
}
/** Host service owning the summary cache, summary queue, and compaction directory builder. */
export declare class SessionMemoryService {
    private readonly ctx;
    private readonly config;
    private readonly store;
    private readonly lifetime;
    private slot;
    private prompInjector;
    private started;
    private disposed;
    private readonly summaryQueue;
    private readonly queuedKeys;
    private readonly attemptedKeys;
    private pumpRunning;
    private readonly waiters;
    constructor(ctx: Context, config: Config | ResolvedConfig);
    /** Wait for state and register tools, listeners, and prompt sections. */
    init(): Promise<void>;
    private injectToolNames;
    private query;
    private liveAgents;
    private warn;
    private wakeWaiters;
    callerOf(exec: ToolRunContext): Caller;
    private groupAccess;
    private authorizeTarget;
    private readTitles;
    private readTarget;
    private options;
    private lookupFor;
    private enqueueMissing;
    private pumpSummaries;
    private waitForSummaries;
    private onSessionEvent;
    private onTurnEnd;
    private onCompactionEnd;
    /** Build the compaction-adverted directory text for one session; empty without compaction. */
    buildCompactionDirectory(sessionId: string): Promise<string>;
    /** Execute the directory action of session_recall. */
    directory(caller: Caller, args: RecallArgs, signal: AbortSignal): Promise<string>;
    /** Execute the read action of session_recall (by page, by turn, or the current page). */
    read(caller: Caller, args: RecallArgs, signal: AbortSignal): Promise<string>;
    /** Execute the search action of session_recall; results are grouped by page. */
    search(caller: Caller, args: RecallArgs, signal: AbortSignal): Promise<string>;
    /** Execute the session_memory_list tool: list only sessions allowed by the active group or cwd boundary. */
    listSessions(caller: Caller, args: ListArgs, signal: AbortSignal): Promise<string>;
    /** Register the two global tools of this service (used by tests and index). */
    tools(): ToolDefinition[];
    /** Dispose listeners, queues, and caches; idempotent. */
    dispose(): void;
}
/** Build the two read-only Chinese global tool definitions bound to one service. */
export declare function defineSessionMemoryTools(service: SessionMemoryService): ToolDefinition[];
export {};
//# sourceMappingURL=service.d.ts.map