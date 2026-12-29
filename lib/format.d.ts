/**
 * Chinese model-facing text rendering for session-memory results. Every
 * result is bounded by explicit character budgets from resolved configuration.
 * @module @trisetide/session-memory/format
 */
import { type SessionPage, type TurnBlock } from './pages.ts';
import type { StoredSummary } from './state.ts';
/** Lookup of one cached LLM summary by exact page content. */
export type SummaryLookup = (page: SessionPage) => StoredSummary | undefined;
/** One grouped search hit displayed under a page. */
export interface SearchGroupHit {
    readonly pageNo: number;
    readonly entries: readonly {
        readonly field: string;
        readonly seq: number | null;
        readonly snippet: string;
    }[];
}
/** One readable session entry for the session_memory_list tool. */
export interface SessionListEntry {
    readonly sessionId: string;
    readonly title: string;
    readonly createdAt: number;
    readonly cwd?: string;
    readonly groupName?: string;
}
/** Tool execution result text plus optional structured count data. */
export interface TextResult {
    readonly text: string;
}
/**
 * Render the paginated page directory with summaries.
 * @param title - target session title.
 * @param pages - complete page list of the session.
 * @param fromPage - 1-based first page to show.
 * @param pageSize - maximum pages shown in this batch.
 * @param lookup - cached summary lookup.
 * @returns Chinese directory text with continuation hint.
 */
export declare function formatDirectory(title: string, pages: readonly SessionPage[], fromPage: number, pageSize: number, lookup: SummaryLookup): string;
/**
 * Render one page's original conversation content, stopping at turn boundaries
 * when the character budget would overflow.
 * @param page - target page.
 * @param lookup - cached summary lookup.
 * @param maxChars - character budget.
 * @returns bounded Chinese page transcript.
 */
export declare function formatReadPage(page: SessionPage, lookup: SummaryLookup, maxChars: number): string;
/**
 * Render one turn's original conversation content.
 * @param page - page containing the turn.
 * @param turn - exact turn block.
 * @param maxChars - character budget.
 * @returns bounded Chinese turn transcript.
 */
export declare function formatReadTurn(page: SessionPage, turn: TurnBlock, maxChars: number): string;
/**
 * Render search hits grouped by page with page summaries.
 * @param title - target session title.
 * @param query - normalized query.
 * @param groups - page-grouped hits.
 * @param pages - full page list for summary lookups.
 * @param lookup - cached summary lookup.
 * @param capped - true when more matching pages existed than displayed.
 * @returns Chinese search result text.
 */
export declare function formatSearch(title: string, query: string, groups: readonly SearchGroupHit[], pages: readonly SessionPage[], lookup: SummaryLookup, capped: boolean): string;
/**
 * Render the paginated authorized session list.
 * @param entries - complete authorized list before paging.
 * @param page - 1-based page number.
 * @param limit - page size after maxListSessions clamping.
 * @returns Chinese list text.
 */
export declare function formatSessionList(entries: readonly SessionListEntry[], page: number, limit: number, totalBeforePage: number): string;
//# sourceMappingURL=format.d.ts.map