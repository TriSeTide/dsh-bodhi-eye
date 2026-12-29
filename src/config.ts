/**
 * Validated plugin configuration and defaults for session-memory.
 * @module @trisetide/session-memory/config
 */

import z from '@deepseek-ai/schemastery'

/** Host configuration of the session-memory bundle row. */
export interface Config {
  /** Absolute plugin state directory under the harness home. */
  readonly stateDir: string
  /** Turns accumulated per session page. Defaults to 8. */
  readonly turnsPerPage?: number
  /** Character budget per session page before a new page begins. Defaults to 4000. */
  readonly pageChars?: number
  /** Maximum directory entries returned by one directory call. Defaults to 30. */
  readonly directoryPageSize?: number
  /** Maximum characters returned by one page or turn read. Defaults to 6000. */
  readonly maxReadChars?: number
  /** Maximum page groups shown by one search call. Defaults to 8. */
  readonly maxSearchPages?: number
  /** Maximum characters of one generated page summary. Defaults to 220. */
  readonly maxSummaryChars?: number
  /** Maximum characters of a page transcript sent to the summarizer. Defaults to 6000. */
  readonly summaryInputChars?: number
  /** Output-token ceiling for a page summary request. Defaults to 512. */
  readonly summaryOutputTokens?: number
  /** End-to-end deadline of one page summary request in milliseconds. Defaults to 20000. */
  readonly summaryTimeoutMs?: number
  /** How long a tool call waits for queued summaries before using previews. Defaults to 1200. */
  readonly summaryWaitMs?: number
  /** Maximum characters of the compaction directory system prompt section. Defaults to 2400. */
  readonly compactionDirectoryMaxChars?: number
  /** Maximum sessions returned by one session_memory_list page. Defaults to 20. */
  readonly maxListSessions?: number
}

/** Loader schema with every field and its default. */
export const Config: z<Config> = z.object({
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
})

/** Validated immutable plugin configuration with all defaults applied. */
export interface ResolvedConfig {
  readonly stateDir: string
  readonly turnsPerPage: number
  readonly pageChars: number
  readonly directoryPageSize: number
  readonly maxReadChars: number
  readonly maxSearchPages: number
  readonly maxSummaryChars: number
  readonly summaryInputChars: number
  readonly summaryOutputTokens: number
  readonly summaryTimeoutMs: number
  readonly summaryWaitMs: number
  readonly compactionDirectoryMaxChars: number
  readonly maxListSessions: number
}

function integerIn(name: string, value: unknown, fallback: number, min: number, max: number): number {
  const resolved = value === undefined ? fallback : value
  if (typeof resolved !== 'number' || !Number.isInteger(resolved) || resolved < min || resolved > max) {
    throw new TypeError(`session-memory: ${name} must be an integer between ${String(min)} and ${String(max)}`)
  }
  return resolved
}

/**
 * Validate untrusted plugin configuration and apply documented defaults.
 * @param config - configured values from the Loader or a direct test call.
 * @returns immutable resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  const raw = (config ?? {}) as Config
  if (typeof raw.stateDir !== 'string' || raw.stateDir.trim() === '') {
    throw new TypeError('session-memory: stateDir must be a non-empty absolute directory')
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
  }
}
