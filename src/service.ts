/**
 * Session-memory Host service: workspace/group authorization, page directory
 * and summary queue, Chinese read/search/list operations, and compaction
 * directory construction for the system prompt.
 * @module @trisetide/session-memory/service
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionEvent, SessionId as SessionIdType, SessionHeader } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-compaction'
import type { SessionQueryEngine, SessionRecord } from '@deepseek-ai/dsh-session-query'
import type { SessionSearchService } from '@deepseek-ai/dsh-session-search'
import type { AuxiliarySlot } from '@deepseek-ai/dsh-auxiliary-model'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { resolveConfig, type Config, type ResolvedConfig } from './config.ts'
import { SessionMemoryError } from './errors.ts'
import {
  buildSessionPages, pageContentHash, pageOfSeq, pageOfTurn, pagePreview, searchPagesByText,
  type PageSearchHit, type SessionPage,
} from './pages.ts'
import { formatDirectory, formatReadPage, formatReadTurn, formatSearch, formatSessionList, type SearchGroupHit, type SessionListEntry } from './format.ts'
import { bindSessionPagesModel, summarisePage } from './summery.ts'
import { SessionMemoryPromptInjector } from './prompt-injection.ts'
import { SummaryStore, type StoredSummary } from './state.ts'

/** Optional daybreak-sentinel session-group surface (absent in standalone use). */
interface DaybreakSentinelLike {
  sessionList?(sessionId: string, signal: AbortSignal): Promise<readonly {
    readonly sessionId: string
    readonly title?: string
    readonly groupName?: string
  }[]>
}

interface AgentRegistryLike {
  list(): Agent[]
}

/** One authorized caller session identity. */
interface Caller {
  readonly id: string
  readonly cwd: string | undefined
}

/** Normalized tool arguments shared by the recall actions. */
export interface RecallArgs {
  readonly action?: string
  readonly session_id?: string
  readonly page?: number
  readonly turn?: number
  readonly from_page?: number
  readonly query?: string
}

/** Normalized tool arguments of the session list tool. */
export interface ListArgs {
  readonly page?: number
  readonly limit?: number
}

interface SummaryJob {
  readonly sessionId: string
  readonly sessionTitle: string
  readonly page: SessionPage
  readonly key: string
}

const FIELDS_LABEL: Record<string, string> = {
  title: '标题',
  prompt: '用户',
  response: '助手',
  thinking: '思考',
  'tool-call': '工具调用',
  'tool-result': '工具结果',
}

function fieldLabel(field: string): string {
  return FIELDS_LABEL[field] ?? '原文'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function titleOfEvents(events: readonly SessionEvent[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === undefined || event.type !== 'session/title') continue
    const title = event.data.title
    if (typeof title === 'string' && title.trim() !== '') return title.trim()
  }
  return undefined
}

function positiveIntegerOrUndefined(name: string, value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new SessionMemoryError(name + ' must be a positive integer', 'SESSION_MEMORY_INVALID_ARGS')
  }
  return value
}

function nonMissing(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Host service owning the summary cache, summary queue, and compaction directory builder. */
export class SessionMemoryService {
  private readonly config: ResolvedConfig
  private readonly store: SummaryStore
  private readonly lifetime = new AbortController()
  private slot: AuxiliarySlot | undefined
  private prompInjector: SessionMemoryPromptInjector | undefined
  private started = false
  private disposed = false
  private readonly summaryQueue: SummaryJob[] = []
  private readonly queuedKeys = new Set<string>()
  private readonly attemptedKeys = new Set<string>()
  private pumpRunning = false
  private readonly waiters = new Set<() => void>()

  constructor(private readonly ctx: Context, config: Config | ResolvedConfig) {
    this.config = resolveConfig(config as Config)
    this.store = new SummaryStore(this.config.stateDir)
  }

  /** Wait for state and register tools, listeners, and prompt sections. */
  async init(): Promise<void> {
    if (this.started) return
    this.started = true
    await this.store.ready
    this.slot = bindSessionPagesModel(this.ctx)
    for (const tool of defineSessionMemoryTools(this)) {
      this.ctx.effect(() => this.ctx.tools.register(tool), 'session-memory.tool:' + tool.name)
    }
    this.ctx.effect(() => () => {
      this.dispose()
    }, 'session-memory.lifetime')
    this.ctx.on('session/event', (session, event) => {
      this.onSessionEvent(String(session.id), event)
    })
    this.injectToolNames()
    this.prompInjector = new SessionMemoryPromptInjector(this.ctx, (sessionId) => this.buildCompactionDirectory(sessionId))
    await this.prompInjector.start()
  }

  private injectToolNames(): void {
    this.ctx.inject(['relentlessSword'], (scope) => {
      const port = scope.get('relentlessSword') as
        | { registerToolName?(toolId: string, nameZh: string): unknown }
        | undefined
      if (port?.registerToolName === undefined) return
      for (const [toolId, nameZh] of [['session_recall', '会话回忆'], ['session_memory_list', '列出会话']] as const) {
        scope.effect(() => {
          const result = port.registerToolName!(toolId, nameZh)
          return typeof result === 'function' ? result as () => void : () => undefined
        }, 'session-memory.tool-name:' + toolId)
      }
    })
  }

  private query(): SessionQueryEngine {
    const service = this.ctx.get('sessionQuery') as SessionQueryEngine | undefined
    if (service === undefined) {
      throw new SessionMemoryError('会话记录服务不可用，暂时无法读取会话记忆。', 'SESSION_MEMORY_STORE_FAILED')
    }
    return service
  }

  private liveAgents(): Agent[] {
    try {
      const registry = this.ctx.get('agents') as AgentRegistryLike | undefined
      return registry?.list() ?? []
    } catch {
      return []
    }
  }

  private warn(message: string): void {
    try { this.ctx.logger.warn('session-memory: ' + message) } catch { /* diagnostics only */ }
  }

  private wakeWaiters(): void {
    for (const check of [...this.waiters]) {
      try { check() } catch { /* waiter containment */ }
    }
  }

  callerOf(exec: ToolRunContext): Caller {
    const agent = exec.agent
    if (agent === undefined) {
      throw new SessionMemoryError('会话记忆工具必须在属于某个会话的代理里调用。', 'SESSION_MEMORY_MISSING_AGENT')
    }
    return { id: String(agent.session.id), cwd: agent.session.header.cwd }
  }

  private async groupAccess(callerId: string, signal: AbortSignal): Promise<{
    readonly grouped: boolean
    readonly members: readonly { sessionId: string; title?: string; groupName?: string }[]
  }> {
    const dbs = this.ctx.get('daybreakSentinel') as DaybreakSentinelLike | undefined
    if (dbs === undefined || typeof dbs.sessionList !== 'function') return { grouped: false, members: [] }
    try {
      const rows = await dbs.sessionList(callerId, signal)
      const members = rows.map(row => ({
        sessionId: String(row.sessionId),
        ...(typeof row.title === 'string' && row.title.trim() !== '' ? { title: row.title.trim() } : {}),
        ...(typeof row.groupName === 'string' && row.groupName.trim() !== '' ? { groupName: row.groupName.trim() } : {}),
      }))
      return { grouped: members.some(member => member.groupName !== undefined), members }
    } catch {
      return { grouped: false, members: [] }
    }
  }

  private async authorizeTarget(caller: Caller, targetId: string, signal: AbortSignal): Promise<void> {
    if (targetId === caller.id) return
    const access = await this.groupAccess(caller.id, signal)
    if (access.grouped) {
      if (access.members.some(member => member.sessionId === targetId)) return
      const groupName = access.members.find(member => member.groupName !== undefined)?.groupName
      throw new SessionMemoryError(
        '会话「' + targetId + '」不在可读取的范围内：当前会话已加入会话群组' + (groupName === undefined ? '' : '「' + groupName + '」')
        + '，只能读取自己和同一群组的会话。',
        'SESSION_MEMORY_UNAUTHORIZED',
      )
    }
    const sessionId = brandString<SessionIdType>(targetId)
    let record: SessionRecord | undefined
    try {
      const records = await this.query().filterSessions([{ kind: 'id', values: [sessionId] }], signal)
      record = records.find(row => String(row.header.id) === targetId)
    } catch (error: unknown) {
      throw new SessionMemoryError('读取会话信息失败：' + errorMessage(error), 'SESSION_MEMORY_STORE_FAILED')
    }
    if (record === undefined) {
      throw new SessionMemoryError('找不到这个会话，或它不在可读取的范围内。', 'SESSION_MEMORY_UNAUTHORIZED')
    }
    if (caller.cwd !== undefined && record.header.cwd === caller.cwd) return
    throw new SessionMemoryError(
      '会话「' + targetId + '」不在可读取的范围内：只能读取自己的会话，或（未加入会话群组时）同一工作目录的会话。',
      'SESSION_MEMORY_UNAUTHORIZED',
    )
  }

  private async readTitles(ids: readonly SessionIdType[], signal: AbortSignal): Promise<ReadonlyMap<string, string>> {
    const titles = new Map<string, string>()
    try {
      const observations = await this.query().readTitleSnapshots(ids, signal)
      for (const observation of observations) {
        if (observation.status === 'rejected') continue
        const title = observation.value.title?.title
        if (typeof title === 'string' && title.trim() !== '') titles.set(String(observation.sessionId), title.trim())
      }
    } catch { /* titles are best-effort */ }
    return titles
  }

  private async readTarget(caller: Caller, sessionIdArg: string | undefined, signal: AbortSignal): Promise<{
    readonly sessionId: string
    readonly title: string
    readonly events: readonly SessionEvent[]
    readonly header: SessionHeader
  }> {
    const requested = typeof sessionIdArg === 'string' ? sessionIdArg.trim() : ''
    const targetId = requested === '' ? caller.id : requested
    await this.authorizeTarget(caller, targetId, signal)
    try {
      const snapshot = await this.query().readSession(brandString<SessionIdType>(targetId))
      const title = titleOfEvents(snapshot.events) ?? '未命名会话'
      return { sessionId: targetId, title, events: snapshot.events, header: snapshot.session }
    } catch (error: unknown) {
      throw new SessionMemoryError('读取会话记录失败：' + errorMessage(error), 'SESSION_MEMORY_STORE_FAILED')
    }
  }

  private options(): { turnsPerPage: number; pageChars: number } {
    return { turnsPerPage: this.config.turnsPerPage, pageChars: this.config.pageChars }
  }

  private lookupFor(sessionId: string): (page: SessionPage) => StoredSummary | undefined {
    return (page) => this.store.get(sessionId, pageContentHash(page))
  }

  private enqueueMissing(sessionId: string, sessionTitle: string, pages: readonly SessionPage[]): void {
    if (this.disposed) return
    for (const page of pages) {
      if (!page.closed) continue
      const key = pageContentHash(page)
      if (this.store.get(sessionId, key) !== undefined) continue
      const jobKey = sessionId + '|' + key
      if (this.queuedKeys.has(jobKey) || this.attemptedKeys.has(jobKey)) continue
      this.queuedKeys.add(jobKey)
      this.summaryQueue.push({ sessionId, sessionTitle, page, key })
    }
    void this.pumpSummaries()
  }

  private async pumpSummaries(): Promise<void> {
    if (this.pumpRunning || this.disposed) return
    this.pumpRunning = true
    try {
      while (!this.disposed) {
        const job = this.summaryQueue.shift()
        if (job === undefined) break
        const jobKey = job.sessionId + '|' + job.key
        try {
          const slot = this.slot
          if (slot !== undefined && this.store.get(job.sessionId, job.key) === undefined && !this.attemptedKeys.has(jobKey)) {
            try {
              const response = await summarisePage(this.ctx, slot, this.config, {
                sessionId: brandString<SessionIdType>(job.sessionId),
                sessionTitle: job.sessionTitle,
                page: job.page,
                signal: this.lifetime.signal,
              })
              await this.store.put(job.sessionId, {
                key: job.key,
                summary: response.summary,
                ...(response.model === undefined ? {} : { model: response.model }),
                updatedAt: Date.now(),
              })
            } catch (error: unknown) {
              this.attemptedKeys.add(jobKey)
              this.warn('page summary failed: ' + errorMessage(error))
            }
          }
        } finally {
          this.queuedKeys.delete(jobKey)
          this.wakeWaiters()
        }
        try { await this.prompInjector?.refreshSession(job.sessionId) } catch { /* prompt refresh is best-effort */ }
      }
    } finally {
      this.pumpRunning = false
      this.wakeWaiters()
    }
  }

  private async waitForSummaries(sessionId: string, keys: readonly string[], waitMs: number): Promise<void> {
    if (waitMs <= 0 || keys.length === 0) return
    const done = (): boolean => keys.every(key => this.store.get(sessionId, key) !== undefined || this.attemptedKeys.has(sessionId + '|' + key))
    if (done()) return
    await new Promise<void>((resolve) => {
      let settled = false
      const check = (): void => {
        if (settled) return
        if (done() || this.disposed) {
          settled = true
          this.waiters.delete(check)
          resolve()
        }
      }
      this.waiters.add(check)
      setTimeout(() => {
        if (settled) return
        settled = true
        this.waiters.delete(check)
        resolve()
      }, waitMs)
    })
  }

  private onSessionEvent(sessionId: string, event: SessionEvent): void {
    try {
      if (event.type === 'turn/end') {
        void this.onTurnEnd(sessionId)
      } else if (event.type === 'compaction/end') {
        const failed = event.data.error !== undefined
        if (!failed) void this.onCompactionEnd(sessionId)
      }
    } catch { /* event hook must not break the loop */ }
  }

  private async onTurnEnd(sessionId: string): Promise<void> {
    try {
      if (this.disposed) return
      if (!this.liveAgents().some(agent => String(agent.session.id) === sessionId)) return
      const snapshot = await this.query().readSession(brandString<SessionIdType>(sessionId))
      const pages = buildSessionPages(snapshot.events, this.options())
      const title = titleOfEvents(snapshot.events) ?? '未命名会话'
      this.enqueueMissing(sessionId, title, pages)
    } catch { /* best-effort background summarisation */ }
  }

  private async onCompactionEnd(sessionId: string): Promise<void> {
    try { await this.prompInjector?.refreshSession(sessionId) } catch { /* prompt refresh is best-effort */ }
  }

  /** Build the compaction-adverted directory text for one session; empty without compaction. */
  async buildCompactionDirectory(sessionId: string): Promise<string> {
    try {
      const snapshot = await this.query().readSession(brandString<SessionIdType>(sessionId))
      const events = snapshot.events
      let throughSeq = -1
      for (const event of events) {
        if (event.type !== 'compaction/summary') continue
        const end = event.data.shadowedRange.end
        if (typeof end === 'number' && end > throughSeq) throughSeq = end
      }
      if (throughSeq < 0) return ''
      const pages = buildSessionPages(events, this.options())
      const compacted = pages.filter(page => page.seqFrom <= throughSeq)
      if (compacted.length === 0) return ''
      const title = titleOfEvents(events) ?? '未命名会话'
      this.enqueueMissing(sessionId, title, pages)
      const lookup = this.lookupFor(sessionId)
      const head = '【压缩前的会话记录目录】上下文已经压缩，压缩前的会话原始记录仍保存在会话日志中，按页列在下面。需要原文细节时调用 session_recall（action="read" page=页号 或 turn=轮号；action="search" query=关键词；省略 session_id 即本会话）。'
      const lines: string[] = [head]
      let used = head.length
      const budget = this.config.compactionDirectoryMaxChars
      let omited = 0
      for (let index = 0; index < compacted.length; index += 1) {
        const page = compacted[index]!
        const st = lookup(page)
        const summary = st !== undefined && st.fallback !== true ? st.summary : '（摘要生成中）' + pagePreview(page)
        const line = '第' + String(page.pageNo) + '页｜轮' + String(page.turnFrom) + '–' + String(page.turnTo) + '｜' + summary
        if (used + line.length + 1 > budget) {
          omited = compacted.length - index
          break
        }
        lines.push(line)
        used += line.length + 1
      }
      if (omited > 0) lines.push('（其余 ' + String(omited) + ' 页请用 session_recall action="directory" 查看完整目录。）')
      return lines.join('\n')
    } catch {
      return ''
    }
  }

  /** Execute the directory action of session_recall. */
  async directory(caller: Caller, args: RecallArgs, signal: AbortSignal): Promise<string> {
    const target = await this.readTarget(caller, args.session_id, signal)
    const pages = buildSessionPages(target.events, this.options())
    if (pages.length === 0) return '会话「' + target.title + '」还没有可回忆的对话记录。'
    const fromPage = args.from_page === undefined ? 1 : positiveIntegerOrUndefined('from_page', args.from_page)!
    this.enqueueMissing(target.sessionId, target.title, pages)
    await this.waitForSummaries(target.sessionId, pages.filter(page => page.closed).map(pageContentHash), this.config.summaryWaitMs)
    return formatDirectory(target.title, pages, fromPage, this.config.directoryPageSize, this.lookupFor(target.sessionId))
  }

  /** Execute the read action of session_recall (by page, by turn, or the current page). */
  async read(caller: Caller, args: RecallArgs, signal: AbortSignal): Promise<string> {
    const target = await this.readTarget(caller, args.session_id, signal)
    const pages = buildSessionPages(target.events, this.options())
    if (pages.length === 0) return '会话「' + target.title + '」还没有可回忆的对话记录。'
    this.enqueueMissing(target.sessionId, target.title, pages)
    const lookup = this.lookupFor(target.sessionId)
    if (args.turn !== undefined) {
      const turnNo = positiveIntegerOrUndefined('turn', args.turn)!
      const page = pageOfTurn(pages, turnNo)
      const block = page?.turns.find(item => item.turn === turnNo)
      if (page === undefined || block === undefined) {
        return '会话「' + target.title + '」没有第 ' + String(turnNo) + ' 轮的可读内容（共 ' + String(pages.length) + ' 页）。可用 session_recall action="directory" 查看目录与轮次范围。'
      }
      return formatReadTurn(page, block, this.config.maxReadChars)
    }
    if (args.page !== undefined) {
      const pageNo = positiveIntegerOrUndefined('page', args.page)!
      const page = pages.find(item => item.pageNo === pageNo)
      if (page === undefined) {
        return '会话「' + target.title + '」没有第 ' + String(pageNo) + ' 页（共 ' + String(pages.length) + ' 页）。可用 session_recall action="directory" 查看目录。'
      }
      return formatReadPage(page, lookup, this.config.maxReadChars)
    }
    return formatReadPage(pages[pages.length - 1]!, lookup, this.config.maxReadChars)
  }

  /** Execute the search action of session_recall; results are grouped by page. */
  async search(caller: Caller, args: RecallArgs, signal: AbortSignal): Promise<string> {
    const query = nonMissing(args.query).trim().replace(/\s+/gu, ' ')
    if (query === '') throw new SessionMemoryError('action="search" 需要提供非空的 query 关键词。', 'SESSION_MEMORY_INVALID_ARGS')
    const target = await this.readTarget(caller, args.session_id, signal)
    const pages = buildSessionPages(target.events, this.options())
    if (pages.length === 0) return '会话「' + target.title + '」还没有可回忆的对话记录。'
    this.enqueueMissing(target.sessionId, target.title, pages)
    const lookup = this.lookupFor(target.sessionId)
    const search = this.ctx.get('sessionSearch') as SessionSearchService | undefined
    let usedIndex = false
    const groupsMap = new Map<number, { field: string; seq: number | null; snippet: string }[]>()
    if (search !== undefined) {
      try {
        const capabilities = search.capabilities()
        if (capabilities.enabled) {
          const limit = Math.max(1, Math.min(80, capabilities.maxLimit))
          const response = await search.searchSession({
            sessionId: brandString<SessionIdType>(target.sessionId),
            query,
            limit,
          }, { signal })
          usedIndex = true
          for (const match of response.items) {
            const seq = match.seq === null ? null : Number(match.seq)
            const page = seq === null
              ? pages[0]
              : pageOfSeq(pages, seq) ?? pages.find(item => seq <= item.seqTo) ?? pages[pages.length - 1]
            if (page === undefined) continue
            const list = groupsMap.get(page.pageNo) ?? []
            list.push({ field: fieldLabel(match.field), seq, snippet: match.snippet })
            groupsMap.set(page.pageNo, list)
          }
        }
      } catch (error: unknown) {
        usedIndex = false
        this.warn('indexed search failed, using text scan: ' + errorMessage(error))
      }
    }
    if (!usedIndex) {
      const hits: PageSearchHit[] = searchPagesByText(pages, query)
      for (const hit of hits) {
        const list = groupsMap.get(hit.pageNo) ?? []
        list.push({ field: '原文', seq: hit.seq, snippet: hit.snippet })
        groupsMap.set(hit.pageNo, list)
      }
    }
    const groups: SearchGroupHit[] = [...groupsMap.entries()]
      .sort((left, right) => left[0] - right[0])
      .map(([pageNo, entries]) => ({ pageNo, entries: entries.slice(0, 4) }))
    const capped = groups.length > this.config.maxSearchPages
    return formatSearch(target.title, query, groups.slice(0, this.config.maxSearchPages), pages, lookup, capped)
  }

  /** Execute the session_memory_list tool: list only sessions allowed by the active group or cwd boundary. */
  async listSessions(caller: Caller, args: ListArgs, signal: AbortSignal): Promise<string> {
    const page = args.page === undefined ? 1 : positiveIntegerOrUndefined('page', args.page)!
    const rawLimit = args.limit === undefined ? this.config.maxListSessions : positiveIntegerOrUndefined('limit', args.limit)!
    const limit = Math.max(1, Math.min(rawLimit, this.config.maxListSessions))
    const query = this.query()
    const access = await this.groupAccess(caller.id, signal)
    const ids = new Set<string>([caller.id])
    if (access.grouped) {
      for (const member of access.members) ids.add(member.sessionId)
    } else if (caller.cwd !== undefined) {
      try {
        const rows = await query.filterSessions([{ kind: 'cwd', values: [caller.cwd] }], signal)
        for (const row of rows) ids.add(String(row.header.id))
      } catch { /* cwd listing is best-effort */ }
    }
    const branded = [...ids].map(id => brandString<SessionIdType>(id))
    let records: readonly SessionRecord[] = []
    try {
      records = await query.filterSessions([{ kind: 'id', values: branded }], signal)
    } catch (error: unknown) {
      throw new SessionMemoryError('列出会话失败：' + errorMessage(error), 'SESSION_MEMORY_STORE_FAILED')
    }
    const titles = await this.readTitles(branded, signal)
    const entries: SessionListEntry[] = records.map(record => {
      const id = String(record.header.id)
      const member = access.members.find(item => item.sessionId === id)
      return {
        sessionId: id,
        title: titles.get(id) ?? member?.title ?? '未命名会话',
        createdAt: record.header.createdAt,
        ...(record.header.cwd === undefined ? {} : { cwd: record.header.cwd }),
        ...(member?.groupName === undefined ? {} : { groupName: member.groupName }),
      }
    })
    entries.sort((left, right) => left.sessionId === caller.id ? -1 : right.sessionId === caller.id ? 1 : right.createdAt - left.createdAt)
    return formatSessionList(entries, page, limit, entries.length)
  }

  /** Register the two global tools of this service (used by tests and index). */
  tools(): ToolDefinition[] {
    return defineSessionMemoryTools(this)
  }

  /** Dispose listeners, queues, and caches; idempotent. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.lifetime.abort()
    this.prompInjector?.dispose()
    this.summaryQueue.splice(0, this.summaryQueue.length)
    this.wakeWaiters()
  }
}

/** Build the two read-only Chinese global tool definitions bound to one service. */
export function defineSessionMemoryTools(service: SessionMemoryService): ToolDefinition[] {
  const TEXT_OUTPUT = {
    schema: { type: 'string' as const },
    render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }],
  }
  return [
    defineTool({
      name: 'session_recall',
      host: 'independent',
      description: '读取会话的近期原始日志记忆。action="directory" 看分页目录与每页摘要；action="read" 按 page（页号）或 turn（轮号）读原文（不填时读当前页）；action="search" 在会话内搜索并把命中按页归组。省略 session_id 即当前会话；填 session_id 可读另一个会话：当前会话已加入 ElyH 会话群组时仅限同一群组的会话，未加入群组时限同一工作目录（cwd 相同）的会话（可先用 session_memory_list 列可读会话）。只读，不修改任何会话。',
      parameters: {
        action: { type: 'string', required: true, enum: ['directory', 'read', 'search'] as const, description: '要做的操作：directory 看分页目录与摘要；read 按页/按轮读原文；search 搜关键词。' },
        session_id: { type: 'string', description: '目标会话 id。省略即当前会话；已加入 ElyH 会话群组时仅可填同群组会话，未加入群组时可填同一工作目录（cwd 相同）的会话；可先用 session_memory_list 查可读会话。' },
        page: { type: 'integer', description: 'action="read" 时的页号（从 1 起）；省略时读当前页（最后一页）。' },
        turn: { type: 'integer', description: 'action="read" 时的轮号；与 page 二选一，turn 优先。' },
        from_page: { type: 'integer', description: 'action="directory" 时的起始页号（默认 1）。' },
        query: { type: 'string', description: 'action="search" 时的搜索关键词；空格分隔的词都要出现。' },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      execute: async (args, exec) => {
        exec.signal.throwIfAborted()
        const caller = service.callerOf(exec)
        const action = String((args as RecallArgs).action ?? '')
        const input = args as RecallArgs
        if (action === 'directory') return await service.directory(caller, input, exec.signal)
        if (action === 'read') return await service.read(caller, input, exec.signal)
        if (action === 'search') return await service.search(caller, input, exec.signal)
        throw new SessionMemoryError('action 只能是 "directory"、"read" 或 "search"。', 'SESSION_MEMORY_INVALID_ARGS')
      },
      presentCall: (args) => {
        const input = args as RecallArgs
        const action = String(input.action ?? '')
        const target = typeof input.session_id === 'string' && input.session_id.trim() !== '' ? '（会话 ' + input.session_id.trim() + '）' : ''
        if (action === 'search') {
          return { card: 'generic' as const, kind: 'search' as const, title: '会话回忆：搜索「' + String(input.query ?? '') + '」' + target, rawInput: args }
        }
        if (action === 'read') {
          const where = input.turn !== undefined ? '第 ' + String(input.turn) + ' 轮' : input.page !== undefined ? '第 ' + String(input.page) + ' 页' : '当前页'
          return { card: 'generic' as const, kind: 'read' as const, title: '会话回忆：读取' + where + target, rawInput: args }
        }
        return { card: 'generic' as const, kind: 'read' as const, title: '会话回忆：查看分页目录' + target, rawInput: args }
      },
    }),
    defineTool({
      name: 'session_memory_list',
      host: 'independent',
      description: '列出当前可读取的会话：如果当前会话已加入 ElyH 会话群组，则只列自己和同一群组的会话；否则列自己与同一工作目录（cwd 相同）的会话。返回会话 id、标题、时间与归属；拿到 id 后可填进 session_recall 的 session_id 读取该会话。支持分页；只读。',
      parameters: {
        page: { type: 'integer', description: '分页页码（从 1 起，默认 1）。' },
        limit: { type: 'integer', description: '每页最多会话数（默认与上限为配置的 maxListSessions）。' },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      execute: async (args, exec) => {
        exec.signal.throwIfAborted()
        const caller = service.callerOf(exec)
        return await service.listSessions(caller, args as ListArgs, exec.signal)
      },
      presentCall: (args) => {
        const page = (args as ListArgs).page
        return { card: 'generic' as const, kind: 'search' as const, title: '列出可读会话' + (page !== undefined ? '（第 ' + String(page) + ' 页）' : ''), rawInput: args }
      },
    }),
  ]
}
