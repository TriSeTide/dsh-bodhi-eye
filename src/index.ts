/**
 * Host entry of @trisetide/session-memory: a read-only Chinese session-memory
 * plugin with paginated session directory, per-page summaries, readable page/turn
 * recall, page-grouped search, authorized session listing, and a post-compaction
 * session directory system prompt section.
 * @module @trisetide/session-memory
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveConfig, type Config } from './config.ts'
import { SessionMemoryService } from './service.ts'

/** Cordis plugin name. */
export const name = 'session-memory'

/** Prerequisite host services. Optional daybreakSentinel/sessionSearch/auxiliaryModel are read lazily. */
export const inject = ['tools', 'systemPrompt', 'sessionQuery']

export type { Config as SessionMemoryConfig } from './config.ts'
export { Config } from './config.ts'
export { SessionMemoryService } from './service.ts'
export { SessionMemoryError } from './errors.ts'

/**
 * Mount the service: validate config, register tools and prompt sections, and
 * begin background summary maintenance.
 * @param ctx - Host context carrying tools, systemPrompt, and sessionQuery.
 * @param config - plugin configuration with stateDir and optional budgets.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const resolved = resolveConfig(config)
  const service = new SessionMemoryService(ctx, resolved)
  await service.init()
}
