/**
 * Validated plugin configuration and defaults for session-memory.
 * @module @trisetide/session-memory/config
 */
import z from '@deepseek-ai/schemastery';
/** Loader schema with every field and its default. */
export const Config = z.object({
    stateDir: z.string().required(),
    turnsPerPage: z.number().step(1).min(2).max(64).default(8),
    pageChars: z.number().step(1).min(200).max(60000).default(4000),
    directoryPageSize: z.number().step(1).min(1).max(100).default(30),
    maxReadChars: z.number().step(1).min(200).max(40000).default(6000),
    maxSearchPages: z.number().step(1).min(1).max(30).default(8),
    maxSummaryChars: z.number().step(1).min(20).max(1000).default(220),
    summaryInputChars: z.number().step(1).min(200).max(30000).default(6000),
    summaryOutputTokens: z.number().step(1).min(64).max(4096).default(512),
    summaryTimeoutMs: z.number().step(1).min(100).max(120000).default(20000),
    summaryWaitMs: z.number().step(1).min(0).max(20000).default(1200),
    compactionDirectoryMaxChars: z.number().step(1).min(200).max(12000).default(2400),
    maxListSessions: z.number().step(1).min(1).max(100).default(20),
});
function integerIn(name, value, fallback, min, max) {
    const resolved = value === undefined ? fallback : value;
    if (typeof resolved !== 'number' || !Number.isInteger(resolved) || resolved < min || resolved > max) {
        throw new TypeError(`session-memory: ${name} must be an integer between ${String(min)} and ${String(max)}`);
    }
    return resolved;
}
/**
 * Validate untrusted plugin configuration and apply documented defaults.
 * @param config - configured values from the Loader or a direct test call.
 * @returns immutable resolved configuration.
 */
export function resolveConfig(config) {
    const raw = (config ?? {});
    if (typeof raw.stateDir !== 'string' || raw.stateDir.trim() === '') {
        throw new TypeError('session-memory: stateDir must be a non-empty absolute directory');
    }
    return {
        stateDir: raw.stateDir,
        turnsPerPage: integerIn('turnsPerPage', raw.turnsPerPage, 8, 2, 64),
        pageChars: integerIn('pageChars', raw.pageChars, 4000, 200, 60000),
        directoryPageSize: integerIn('directoryPageSize', raw.directoryPageSize, 30, 1, 100),
        maxReadChars: integerIn('maxReadChars', raw.maxReadChars, 6000, 200, 40000),
        maxSearchPages: integerIn('maxSearchPages', raw.maxSearchPages, 8, 1, 30),
        maxSummaryChars: integerIn('maxSummaryChars', raw.maxSummaryChars, 220, 20, 1000),
        summaryInputChars: integerIn('summaryInputChars', raw.summaryInputChars, 6000, 200, 30000),
        summaryOutputTokens: integerIn('summaryOutputTokens', raw.summaryOutputTokens, 512, 64, 4096),
        summaryTimeoutMs: integerIn('summaryTimeoutMs', raw.summaryTimeoutMs, 20000, 100, 120000),
        summaryWaitMs: integerIn('summaryWaitMs', raw.summaryWaitMs, 1200, 0, 20000),
        compactionDirectoryMaxChars: integerIn('compactionDirectoryMaxChars', raw.compactionDirectoryMaxChars, 2400, 200, 12000),
        maxListSessions: integerIn('maxListSessions', raw.maxListSessions, 20, 1, 100),
    };
}
//# sourceMappingURL=config.js.map