/**
 * Pure session-log page model: turn grouping, page splitting, content hashing,
 * preview/summary input text, and page-level search helpers.
 * @module @trisetide/session-memory/pages
 */
import { createHash } from 'node:crypto';
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function textBlocks(content, kind) {
    if (!Array.isArray(content))
        return [];
    const parts = [];
    for (const block of content) {
        if (!isRecord(block) || block['type'] !== kind)
            continue;
        const text = block['text'];
        if (typeof text === 'string' && text.trim() !== '')
            parts.push(text);
    }
    return parts;
}
/** Visible content text (text blocks only; reasoning and tool-call blocks stay out). */
export function visibleText(content) {
    return textBlocks(content, 'text').join('\n\n');
}
function itemChars(item) {
    if (item.kind === 'tool')
        return item.name.length + Math.min(item.args.length, 120);
    return item.text.length;
}
function turnOf(event, lastTurn) {
    if (event.type !== 'turn/start')
        return lastTurn + 1;
    const value = event.data.turn;
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : lastTurn + 1;
}
/** Group raw log events into visible turn blocks; structural events are ignored. */
export function buildTurnBlocks(events) {
    const turns = [];
    const callIndex = new Map();
    let current;
    let lastTurn = 0;
    const begin = (turn, event) => {
        current = {
            turn,
            seqFrom: event.seq,
            seqTo: event.seq,
            timeFrom: event.time,
            timeTo: event.time,
            items: [],
            chars: 0,
        };
        turns.push(current);
    };
    for (const event of events) {
        if (event.type === 'turn/start') {
            lastTurn = turnOf(event, lastTurn);
            begin(lastTurn, event);
            continue;
        }
        if (current === undefined) {
            lastTurn += 1;
            begin(lastTurn, event);
        }
        const turn = current;
        turn.seqTo = event.seq;
        turn.timeTo = event.time;
        if (event.type === 'user/message') {
            if (event.surfaceOp !== 'append' || event.data.source.kind !== 'user')
                continue;
            const text = visibleText(event.data.content);
            if (text.trim() === '')
                continue;
            const item = { kind: 'user', seq: event.seq, text };
            turn.items.push(item);
            turn.chars += itemChars(item);
        }
        else if (event.type === 'assistant/message') {
            if (event.surfaceOp !== 'append')
                continue;
            const text = visibleText(event.data.message.content);
            if (text.trim() === '')
                continue;
            const item = { kind: 'assistant', seq: event.seq, text };
            turn.items.push(item);
            turn.chars += itemChars(item);
        }
        else if (event.type === 'tool/call') {
            const item = {
                kind: 'tool',
                seq: event.seq,
                name: String(event.data.name ?? ''),
                args: typeof event.data.arguments === 'string' ? event.data.arguments : '',
            };
            turn.items.push(item);
            turn.chars += itemChars(item);
            callIndex.set(String(event.data.callId), item);
        }
        else if (event.type === 'tool/result') {
            if (event.surfaceOp !== 'append')
                continue;
            const message = event.data.message;
            const item = callIndex.get(String(message.toolCallId));
            if (item === undefined)
                continue;
            const error = event.data.error;
            const reason = error !== undefined && typeof error.reason === 'string' && error.reason.trim() !== ''
                ? error.reason.trim().slice(0, 80)
                : undefined;
            item.state = {
                ok: message.isError !== true,
                chars: visibleText(message.content).length,
                ...(reason === undefined ? {} : { error: reason }),
            };
        }
    }
    return turns.filter(turn => turn.items.length > 0);
}
/** Split visible turns into consecutive pages; the last page stays open. */
export function buildSessionPages(events, options) {
    const turns = buildTurnBlocks(events);
    const pages = [];
    let current;
    const begin = (turn) => {
        const page = {
            pageNo: pages.length + 1,
            turnFrom: turn.turn,
            turnTo: turn.turn,
            seqFrom: turn.seqFrom,
            seqTo: turn.seqTo,
            timeFrom: turn.timeFrom,
            timeTo: turn.timeTo,
            turns: [],
            chars: 0,
            closed: true,
        };
        pages.push(page);
        return page;
    };
    for (const turn of turns) {
        if (current === undefined
            || current.turns.length >= options.turnsPerPage
            || (current.chars > 0 && current.chars + turn.chars > options.pageChars)) {
            current = begin(turn);
        }
        const page = current;
        page.turns.push(turn);
        page.turnTo = turn.turn;
        page.seqTo = turn.seqTo;
        page.timeTo = turn.timeTo;
        page.chars += turn.chars;
    }
    for (let index = 0; index < pages.length; index += 1)
        pages[index].closed = index < pages.length - 1;
    return pages;
}
/** Stable content hash of one page; a changed page invalidates its cached summary. */
export function pageContentHash(page) {
    const parts = [`page:${String(page.pageNo)}|turn:${String(page.turnFrom)}-${String(page.turnTo)}`];
    for (const turn of page.turns) {
        parts.push(`#${String(turn.turn)}`);
        for (const item of turn.items) {
            if (item.kind === 'tool') {
                const state = item.state;
                const stateText = state === undefined ? '' : state.ok ? `ok:${String(state.chars)}` : `err:${state.error ?? ''}`;
                parts.push(`tool|${item.name}|${item.args}|${stateText}`);
            }
            else {
                parts.push(`${item.kind}|${item.text}`);
            }
        }
    }
    return createHash('sha256').update(parts.join('\n')).digest('hex');
}
function truncate(text, maxChars) {
    if (maxChars <= 0 || text.length <= maxChars)
        return text;
    return text.slice(0, Math.max(0, maxChars - 1)) + '…';
}
function toolLine(item) {
    const args = item.args.replace(/\s+/gu, ' ').trim();
    return args === '' ? `（工具调用）${item.name}` : `（工具调用）${item.name} ${truncate(args, 110)}`;
}
/** Summary input text of one page; fixed budgets keep summary requests bounded. */
export function pageContentForSummary(title, page, maxChars) {
    const lines = [`会话标题：${title}`, `第 ${String(page.pageNo)} 页（轮 ${String(page.turnFrom)}–${String(page.turnTo)}）`];
    for (const turn of page.turns) {
        lines.push('', `【轮 ${String(turn.turn)}】`);
        for (const item of turn.items) {
            if (item.kind === 'user')
                lines.push(`用户：${item.text}`);
            else if (item.kind === 'assistant')
                lines.push(`助手：${item.text}`);
            else if (item.kind === 'tool')
                lines.push(toolLine(item));
        }
    }
    return truncate(lines.join('\n'), maxChars);
}
/** Deterministic readable preview used when no LLM summary is available yet. */
export function pagePreview(page) {
    let prompt = '';
    let reply = '';
    const tools = [];
    for (const turn of page.turns) {
        for (const item of turn.items) {
            if (item.kind === 'user' && prompt === '')
                prompt = item.text;
            else if (item.kind === 'assistant' && item.text.trim() !== '')
                reply = item.text;
            else if (item.kind === 'tool' && tools.length < 4)
                tools.push(item.name);
        }
    }
    const pieces = [];
    if (prompt !== '')
        pieces.push(`用户：${truncate(prompt.replace(/\s+/gu, ' ').trim(), 36)}`);
    if (reply !== '')
        pieces.push(`助手：${truncate(reply.replace(/\s+/gu, ' ').trim(), 44)}`);
    if (pieces.length === 0 && tools.length > 0)
        pieces.push(`工具调用：${tools.join('、')}`);
    return pieces.length === 0 ? '（这一页没有可显示的文本）' : pieces.join('；');
}
/** Plain text of a whole page for the index-less search fallback. */
function pagePlainText(page) {
    const parts = [];
    for (const turn of page.turns) {
        for (const item of turn.items) {
            if (item.kind === 'tool')
                parts.push(item.name, item.args);
            else
                parts.push(item.text);
        }
    }
    return parts.join('\n');
}
/** Case-insensitive all-terms substring search over page texts (index fallback). */
export function searchPagesByText(pages, query) {
    const terms = query.toLowerCase().split(/\s+/u).filter(term => term !== '');
    if (terms.length === 0)
        return [];
    const hits = [];
    for (const page of pages) {
        const text = pagePlainText(page);
        const lower = text.toLowerCase();
        if (!terms.every(term => lower.includes(term)))
            continue;
        const index = lower.indexOf(terms[0]);
        const start = Math.max(0, index - 60);
        const end = Math.min(text.length, index + 140);
        const snippet = (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/gu, ' ').trim() + (end < text.length ? '…' : '');
        hits.push({ pageNo: page.pageNo, seq: page.seqFrom, snippet });
    }
    return hits;
}
/** Locate the page containing one turn, or the page containing a seq. */
export function pageOfTurn(pages, turn) {
    return pages.find(page => page.turnFrom <= turn && turn <= page.turnTo);
}
/** Locate the page containing one event seq. */
export function pageOfSeq(pages, seq) {
    return pages.find(page => page.seqFrom <= seq && seq <= page.seqTo);
}
//# sourceMappingURL=pages.js.map