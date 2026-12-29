/**
 * Pure session-log page model: turn grouping, page splitting, content hashing,
 * preview/summary input text, and page-level search helpers.
 * @module @trisetide/session-memory/pages
 */
import type { SessionEvent } from '@deepseek-ai/dsh-session';
/** Extractable visible message block kinds. */
export interface PageToolState {
    readonly ok: boolean;
    readonly chars: number;
    readonly error?: string;
}
/** One text item in a turn: a human prompt or an assistant text block group. */
export interface PageTextItem {
    readonly kind: 'user' | 'assistant';
    readonly seq: number;
    readonly text: string;
}
/** One tool call summary item; the result body is never retained, only its status. */
export interface PageToolItem {
    readonly kind: 'tool';
    readonly seq: number;
    readonly name: string;
    readonly args: string;
    state?: PageToolState;
}
/** One visible item of a turn. */
export type PageItem = PageTextItem | PageToolItem;
/** Visible events of one turn, bounded by the turn start and the next turn. */
export interface TurnBlock {
    readonly turn: number;
    seqFrom: number;
    seqTo: number;
    timeFrom: number;
    timeTo: number;
    readonly items: PageItem[];
    chars: number;
}
/** One session page: consecutive turns split by the configured turn and char budgets. */
export interface SessionPage {
    readonly pageNo: number;
    readonly turnFrom: number;
    turnTo: number;
    readonly seqFrom: number;
    seqTo: number;
    readonly timeFrom: number;
    timeTo: number;
    readonly turns: readonly TurnBlock[];
    chars: number;
    closed: boolean;
}
/** Page layout budgets. */
export interface PageOptions {
    readonly turnsPerPage: number;
    readonly pageChars: number;
}
/** One page search hit used when no full-text index is available. */
export interface PageSearchHit {
    readonly pageNo: number;
    readonly seq: number;
    readonly snippet: string;
}
/** Visible content text (text blocks only; reasoning and tool-call blocks stay out). */
export declare function visibleText(content: unknown): string;
/** Group raw log events into visible turn blocks; structural events are ignored. */
export declare function buildTurnBlocks(events: readonly SessionEvent[]): TurnBlock[];
/** Split visible turns into consecutive pages; the last page stays open. */
export declare function buildSessionPages(events: readonly SessionEvent[], options: PageOptions): SessionPage[];
/** Stable content hash of one page; a changed page invalidates its cached summary. */
export declare function pageContentHash(page: SessionPage): string;
/** Summary input text of one page; fixed budgets keep summary requests bounded. */
export declare function pageContentForSummary(title: string, page: SessionPage, maxChars: number): string;
/** Deterministic readable preview used when no LLM summary is available yet. */
export declare function pagePreview(page: SessionPage): string;
/** Case-insensitive all-terms substring search over page texts (index fallback). */
export declare function searchPagesByText(pages: readonly SessionPage[], query: string): PageSearchHit[];
/** Locate the page containing one turn, or the page containing a seq. */
export declare function pageOfTurn(pages: readonly SessionPage[], turn: number): SessionPage | undefined;
/** Locate the page containing one event seq. */
export declare function pageOfSeq(pages: readonly SessionPage[], seq: number): SessionPage | undefined;
//# sourceMappingURL=pages.d.ts.map