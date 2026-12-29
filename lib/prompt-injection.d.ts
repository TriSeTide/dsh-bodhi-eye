/**
 * Agent-scoped system prompt sections for session-memory: one fixed Chinese
 * recall guidance and one compaction-time directory snapshot of this session.
 * @module @trisetide/session-memory/prompt-injection
 */
import type { Context } from '@deepseek-ai/cordis';
/** Section name of the fixed session-memory recall guidance. */
export declare const SESSION_MEMORY_GUIDE_SECTION_NAME = "session-memory:guide";
/** Section order of the fixed guidance. */
export declare const SESSION_MEMORY_GUIDE_SECTION_ORDER = 415;
/** Replacement notice when the guidance text changes. */
export declare const SESSION_MEMORY_GUIDE_REPLACEMENT_NOTICE = "The earlier session-memory recall guidance changed or no longer applies.";
/** Retirement notice when the plugin unmounts. */
export declare const SESSION_MEMORY_GUIDE_RETIREMENT_NOTICE = "The earlier session-memory recall guidance no longer applies.";
/** Section name of the post-compaction session directory. */
export declare const SESSION_MEMORY_DIRECTORY_SECTION_NAME = "session-memory:directory";
/** Section order of the post-compaction session directory. */
export declare const SESSION_MEMORY_DIRECTORY_SECTION_ORDER = 420;
/** Replacement notice when the compated directory changes. */
export declare const SESSION_MEMORY_DIRECTORY_REPLACEMENT_NOTICE = "The earlier session-memory compated session directory changed or no longer applies.";
/** Retirement notice when the plugin unmounts. */
export declare const SESSION_MEMORY_DIRECTORY_RETIREMENT_NOTICE = "The earlier session-memory compated session directory no longer applies.";
/** Fixed Chinese prompt telling the model how to use session_recall. */
export declare const SESSION_MEMORY_GUIDE_TEXT: string;
/** Keeps one guide section and one compaction directory section per live Agent. */
export declare class SessionMemoryPromptInjector {
    private readonly ctx;
    private readonly buildDirectory;
    private readonly agents;
    private readonly registrations;
    private readonly pending;
    private started;
    private disposed;
    constructor(ctx: Context, buildDirectory: (sessionId: string) => Promise<string>);
    private liveAgents;
    private disposeRegistration;
    private ensureRegistration;
    private attach;
    /** Install Agent listeners and register sections for Agents already alive. */
    start(): Promise<void>;
    /** Recompute every live Agent's directory after a compaction or summary completion. */
    refreshAll(): Promise<void>;
    /** Recompute one Session's directory text while its Agent is live. */
    refreshSession(sessionId: string): Promise<void>;
    /** Dispose one Agent's registrations and cached text. */
    forget(sessionId: string): void;
    /** Remove every Agent-owned section; later assemblies retire the sources normally. */
    dispose(): void;
}
//# sourceMappingURL=prompt-injection.d.ts.map