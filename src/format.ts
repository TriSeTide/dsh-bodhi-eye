/**
 * Chinese model-facing text rendering for session-memory results. Every
 * result is bounded by explicit character budgets from resolved configuration.
 * @module @trisetide/session-memory/format
 */

import { pagePreview, type PageItem, type PageToolItem, type SessionPage, type TurnBlock } from './pages.ts'
import type { StoredSummary } from './state.ts'

/** Lookup of one cached LLM summary by exact page content. */
export type SummaryLookup = (page: SessionPage) => StoredSummary | undefined

/** One grouped search hit displayed under a page. */
export interface SearchGroupHit {
  readonly pageNo: number
  readonly entries: readonly { readonly field: string; readonly seq: number | null; readonly snippet: string }[]
}

/** One readable session entry for the session_memory_list tool. */
export interface SessionListEntry {
  readonly sessionId: string
  readonly title: string
  readonly createdAt: number
  readonly cwd?: string
  readonly groupName?: string
}

/** Tool execution result text plus optional structured count data. */
export interface TextResult {
  readonly text: string
}

function truncate(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) return text
  return text.slice(0, Math.max(0, maxChars - 1)) + '…'
}

function formatTime(value: number): string {
  return value <= 0 ? '时间未知' : new Date(value).toISOString()
}

function summaryOf(page: SessionPage, lookup: SummaryLookup): string {
  const st = lookup(page)
  if (st !== undefined && st.fallback !== true) return st.summary
  return '（摘要生成中）预览：' + pagePreview(page)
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
export function formatDirectory(
  title: string,
  pages: readonly SessionPage[],
  fromPage: number,
  pageSize: number,
  lookup: SummaryLookup,
): string {
  if (pages.length === 0) return '会话「' + title + '」还没有可回忆的对话记录。'
  const start = Math.max(1, Math.min(fromPage, pages.length))
  const end = Math.min(pages.length, start + pageSize - 1)
  const last = pages[pages.length - 1]!
  const out: string[] = [
    '会话「' + title + '」的分页目录：共 ' + String(pages.length) + ' 页（轮 ' + String(pages[0]!.turnFrom) + '–' + String(last.turnTo) + '，每页 ' + String(pageSize) + ' 页内查看）。',
  ]
  for (const page of pages.slice(start - 1, end)) {
    const status = page.closed ? '' : '（当前页·进行中）'
    out.push(
      '第' + String(page.pageNo) + '页｜轮' + String(page.turnFrom) + '–' + String(page.turnTo)
      + '｜seq ' + String(page.seqFrom) + '–' + String(page.seqTo)
      + '｜' + formatTime(page.timeFrom) + status + '｜' + summaryOf(page, lookup),
    )
  }
  if (end < pages.length) out.push('（本批显示第 ' + String(start) + '–' + String(end) + ' 页；继续看目录请传 from_page=' + String(end + 1) + '）')
  else if (start > 1) out.push('（本批显示第 ' + String(start) + '–' + String(end) + ' 页，已是目录末尾）')
  out.push('要读原文：session_recall action="read" page=页号（或用 turn=轮号）；要搜内容：action="search" query=关键词。')
  return out.join('\n')
}

function toolSummary(item: PageToolItem): string {
  const args = item.args.replace(/\s+/gu, ' ').trim()
  let line = '· 工具调用：' + item.name + (args === '' ? '' : ' ' + truncate(args, 110))
  if (item.state !== undefined) {
    line += item.state.ok
      ? '（结果 ' + String(item.state.chars) + ' 字已省略）'
      : '（失败：' + truncate(item.state.error ?? '错误', 80) + '）'
  }
  return line
}

function itemText(item: PageItem): string {
  if (item.kind === 'user') return '用户：' + item.text
  if (item.kind === 'assistant') return '助手：' + item.text
  if (item.kind === 'tool') return toolSummary(item)
  return ''
}

function turnLines(turn: TurnBlock): string[] {
  const out: string[] = ['', '## 轮 ' + String(turn.turn)]
  for (const item of turn.items) out.push(itemText(item))
  return out
}

/**
 * Render one page's original conversation content, stopping at turn boundaries
 * when the character budget would overflow.
 * @param page - target page.
 * @param lookup - cached summary lookup.
 * @param maxChars - character budget.
 * @returns bounded Chinese page transcript.
 */
export function formatReadPage(page: SessionPage, lookup: SummaryLookup, maxChars: number): string {
  const st = lookup(page)
  const head = [
    '会话页面：第 ' + String(page.pageNo) + ' 页（轮 ' + String(page.turnFrom) + '–' + String(page.turnTo)
    + '，seq ' + String(page.seqFrom) + '–' + String(page.seqTo) + (page.closed ? '' : '，当前页·进行中') + '）',
    '摘要：' + (st !== undefined && st.fallback !== true ? st.summary : pagePreview(page)),
  ].join('\n')
  return head + '\n' + renderTurns(page.turns, maxChars, 1)
}

/**
 * Render one turn's original conversation content.
 * @param page - page containing the turn.
 * @param turn - exact turn block.
 * @param maxChars - character budget.
 * @returns bounded Chinese turn transcript.
 */
export function formatReadTurn(page: SessionPage, turn: TurnBlock, maxChars: number): string {
  const head = '轮 ' + String(turn.turn) + '（第 ' + String(page.pageNo) + ' 页，seq ' + String(turn.seqFrom) + '–' + String(turn.seqTo) + '）'
  return head + '\n' + renderTurns([turn], maxChars, turn.turn)
}

function renderTurns(turns: readonly TurnBlock[], maxChars: number, nextHintTurn: number): string {
  const out: string[] = []
  let used = 0
  let stoppedAt: number | undefined
  for (const turn of turns) {
    const lines = turnLines(turn)
    const cost = lines.reduce((sum, line) => sum + line.length + 1, 0)
    if (used + cost > maxChars && out.length > 0) {
      stoppedAt = turn.turn
      break
    }
    if (used + cost > maxChars) {
      const raw = lines.join('\n')
      const remain = Math.max(40, maxChars - used)
      out.push(truncate(raw, remain))
      out.push('…（内容超过本次上限已截断；可用 turn=' + String(turn.turn) + ' 单独读取）')
      used += remain + 10
      stoppedAt = turns.at(turns.indexOf(turn) + 1)?.turn
      break
    }
    out.push(lines.join('\n'))
    used += cost
  }
  if (stoppedAt !== undefined) out.push('（还有后续轮次未显示；可用 session_recall action="read" turn=' + String(stoppedAt ?? nextHintTurn) + ' 继续读取）')
  return out.join('\n\n').trim()
}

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
export function formatSearch(
  title: string,
  query: string,
  groups: readonly SearchGroupHit[],
  pages: readonly SessionPage[],
  lookup: SummaryLookup,
  capped: boolean,
): string {
  if (groups.length === 0) {
    return '没有在会话「' + title + '」中找到包含「' + query + '」的记录。可以换关键词，或先用 session_recall action="directory" 查看分页目录。'
  }
  const out: string[] = ['在会话「' + title + '」中搜索「' + query + '」：命中 ' + String(groups.length) + ' 页' + (capped ? '（结果较多，仅显示前 ' + String(groups.length) + ' 页）' : '') + '。']
  for (const group of groups) {
    const page = pages.find(item => item.pageNo === group.pageNo)
    if (page === undefined) continue
    out.push('', '第' + String(page.pageNo) + '页（轮 ' + String(page.turnFrom) + '–' + String(page.turnTo) + '）· ' + summaryOf(page, lookup))
    for (const entry of group.entries) {
      out.push('  - [' + entry.field + (entry.seq === null ? '' : ' seq ' + String(entry.seq)) + '] ' + truncate(entry.snippet.replace(/\s+/gu, ' ').trim(), 180))
    }
    out.push('  → 读原文：session_recall action="read" page=' + String(page.pageNo))
  }
  if (capped) out.push('', '（命中太多：请换更具体的关键词，或用 action="read" 看相关页。）')
  return out.join('\n')
}

/**
 * Render the paginated authorized session list.
 * @param entries - complete authorized list before paging.
 * @param page - 1-based page number.
 * @param limit - page size after maxListSessions clamping.
 * @returns Chinese list text.
 */
export function formatSessionList(
  entries: readonly SessionListEntry[],
  page: number,
  limit: number,
  totalBeforePage: number,
): string {
  if (entries.length === 0) return '没有可读取的会话。当前会话可直接用 session_recall（省略 session_id）。'
  const start = (page - 1) * limit
  const slice = entries.slice(start, start + limit)
  const out: string[] = ['可读取的会话（共 ' + String(totalBeforePage) + ' 个，本页第 ' + String(start + 1) + '–' + String(start + slice.length) + ' 个）：']
  for (const [index, entry] of slice.entries()) {
    const tags: string[] = []
    if (entry.groupName !== undefined) tags.push('同群组:' + entry.groupName)
    else if (entry.cwd !== undefined) tags.push('同目录')
    else if (entry.cwd === undefined) tags.push('无工作区')
    out.push(String(start + index + 1) + '. ' + entry.sessionId + ' · 「' + entry.title + '」· ' + formatTime(entry.createdAt) + ' · ' + tags.join('，'))
  }
  if (start + slice.length < totalBeforePage) out.push('（还有更多，传 page=' + String(page + 1) + ' 继续）')
  out.push('读取某个会话：session_recall action="directory"（或 read/search）并填 session_id=上面的 id；不填 session_id 即当前会话。')
  return out.join('\n')
}

