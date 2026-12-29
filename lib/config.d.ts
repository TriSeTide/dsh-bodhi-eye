/**
 * Validated plugin configuration and defaults for session-memory.
 * @module @trisetide/session-memory/config
 */
import z from '@deepseek-ai/schemastery';
/** Host configuration of the session-memory bundle row. */
export interface Config {
    /** Absolute plugin state directory under the harness home. */
    readonly stateDir: string;
    /** Turns accumulated per session page. Defaults to 8. */
    readonly turnsPerPage?: number;
    /** Character budget per session page before a new page begins. Defaults to 4000. */
    readonly pageChars?: number;
    /** Maximum directory entries returned by one directory call. Defaults to 30. */
    readonly directoryPageSize?: number;
    /** Maximum characters returned by one page or turn read. Defaults to 6000. */
    readonly maxReadChars?: number;
    /** Maximum page groups shown by one search call. Defaults to 8. */
    readonly maxSearchPages?: number;
    /** Maximum characters of one generated page summary. Defaults to 220. */
    readonly maxSummaryChars?: number;
    /** Maximum characters of a page transcript sent to the summarizer. Defaults to 6000. */
    readonly summaryInputChars?: number;
    /** Output-token ceiling for a page summary request. Defaults to 512. */
    readonly summaryOutputTokens?: number;
    /** End-to-end deadline of one page summary request in milliseconds. Defaults to 20000. */
    readonly summaryTimeoutMs?: number;
    /** How long a tool call waits for queued summaries before using previews. Defaults to 1200. */
    readonly summaryWaitMs?: number;
    /** Maximum characters of the compaction directory system prompt section. Defaults to 2400. */
    readonly compactionDirectoryMaxChars?: number;
    /** Maximum sessions returned by one session_memory_list page. Defaults to 20. */
    readonly maxListSessions?: number;
}
/** Loader schema with every field and its default. */
export declare const Config: z<Config>;
/** Validated immutable plugin configuration with all defaults applied. */
export interface ResolvedConfig {
    readonly stateDir: string;
    readonly turnsPerPage: number;
    readonly pageChars: number;
    readonly directoryPageSize: number;
    readonly maxReadChars: number;
    readonly maxSearchPages: number;
    readonly maxSummaryChars: number;
    readonly summaryInputChars: number;
    readonly summaryOutputTokens: number;
    readonly summaryTimeoutMs: number;
    readonly summaryWaitMs: number;
    readonly compactionDirectoryMaxChars: number;
    readonly maxListSessions: number;
}
/**
 * Validate untrusted plugin configuration and apply documented defaults.
 * @param config - configured values from the Loader or a direct test call.
 * @returns immutable resolved configuration.
 */
export declare function resolveConfig(config: Config): ResolvedConfig;
//# sourceMappingURL=config.d.ts.map