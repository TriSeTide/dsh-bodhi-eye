/**
 * Per-plugin summary cache: one JSON document keyed by session and page-content
 * hash, with serialized atomic writes. It never writes into Session logs.
 * @module @trisetide/session-memory/state
 */
/** One cached page summary bound to an exact page-content hash. */
export interface StoredSummary {
    /** SHA-256 content hash of the summarized page. */
    readonly key: string;
    /** Chinese summary text (or a marked deterministic preview fallback). */
    readonly summary: string;
    /** True when the summary is the deterministic fallback preview. */
    readonly fallback?: boolean;
    /** Exact model that wrote the summary when known. */
    readonly model?: string;
    /** Summary write time in Unix epoch milliseconds. */
    readonly updatedAt: number;
}
/** Serially persisted summary cache under the plugin state directory. */
export declare class SummaryStore {
    private readonly stateDir;
    /** Resolves after the first load. */
    readonly ready: Promise<void>;
    private data;
    private loaded;
    private queue;
    constructor(stateDir: string);
    private get file();
    private load;
    /** Read one cached summary by exact session and page-content hash. */
    get(sessionId: string, key: string): StoredSummary | undefined;
    /**
     * Store one summary and persist the whole cache atomically.
     * @param sessionId - owning session id.
     * @param summary - validated summary record.
     * @returns when the write has completed.
     */
    put(sessionId: string, summary: StoredSummary): Promise<void>;
    private writeAtomic;
}
//# sourceMappingURL=state.d.ts.map