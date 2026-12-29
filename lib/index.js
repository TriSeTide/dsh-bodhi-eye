/**
 * Host entry of @trisetide/bodhi-eye: a read-only Chinese bodhi-eye
 * plugin with paginated session directory, per-page summaries, readable page/turn
 * recall, page-grouped search, authorized session listing, and a post-compaction
 * session directory system prompt section.
 * @module @trisetide/bodhi-eye
 */
import { resolveConfig } from "./config.js";
import { SessionMemoryService } from "./service.js";
/** Cordis plugin name. */
export const name = 'bodhi-eye';
/** Prerequisite host services. Optional daybreakSentinel/sessionSearch/auxiliaryModel are read lazily. */
export const inject = ['tools', 'systemPrompt', 'sessionQuery'];
export { Config } from "./config.js";
export { SessionMemoryService } from "./service.js";
export { SessionMemoryError } from "./errors.js";
/**
 * Mount the service: validate config, register tools and prompt sections, and
 * begin background summary maintenance.
 * @param ctx - Host context carrying tools, systemPrompt, and sessionQuery.
 * @param config - plugin configuration with stateDir and optional budgets.
 */
export async function apply(ctx, config) {
    const resolved = resolveConfig(config);
    const service = new SessionMemoryService(ctx, resolved);
    await service.init();
}
//# sourceMappingURL=index.js.map