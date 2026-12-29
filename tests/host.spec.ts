import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentRegistry, { type Agent, assembleContextFor } from '@deepseek-ai/dsh-agent'
import { createMessage, createToolResultMessage, createUserMessage, type ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionQueryEngine from '@deepseek-ai/dsh-session-query'
import SessionSearchService, {
  SESSION_SEARCH_FIELDS,
  type SessionSearchCapabilities,
  type SessionSearchMatch,
  type SessionSearchOptions,
  type SessionSearchQuery,
  type SessionSearchStreamFrame,
  type SessionSearchWithinQuery,
  type SessionSearchWithinResult,
} from '@deepseek-ai/dsh-session-search'
import { CompactionId } from '@deepseek-ai/dsh-compaction'
import { SessionSeq, type Session, type SessionId as SessionIdValue } from '@deepseek-ai/dsh-session'
import { createLiveSession, mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as SessionMemory from '../src/index.ts'
import {
  buildSessionPages, pageContentHash,
} from '../src/pages.ts'
import {
  SESSION_MEMORY_DIRECTORY_SECTION_NAME, SESSION_MEMORY_GUIDE_SECTION_NAME, SESSION_MEMORY_GUIDE_TEXT,
} from '../src/prompt-injection.ts'

interface MountedContext {
  readonly ctx: Context
  readonly fiber: Fiber
  readonly root: string
  dispose(): Promise<void>
}
const activeContexts: MountedContext[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const mounted of activeContexts.splice(0)) await mounted.dispose()
  FakeSearch.enabled = false
  FakeSearch.matches = []
})

class FakeQuery extends SessionQueryEngine {
  override searchSessions(): Promise<never> {
    return Promise.reject(new Error('the session-memory tools read through readSession/filterSessions'))
  }

  override searchEvents(): Promise<never> {
    return Promise.reject(new Error('the session-memory tools read through readSession/filterSessions'))
  }
}

class FakeSearch extends SessionSearchService {
  static enabled = false
  static matches: SessionSearchMatch[] = []

  override capabilities(): SessionSearchCapabilities {
    return { enabled: FakeSearch.enabled, indexedFields: SESSION_SEARCH_FIELDS, maxLimit: 100 }
  }

  override async *stream(
    _query: SessionSearchQuery,
    _options?: SessionSearchOptions,
  ): AsyncIterable<SessionSearchStreamFrame> {
    yield { type: 'done', hasMore: false, complete: true }
  }

  override async searchSession(
    query: SessionSearchWithinQuery,
    _options?: Pick<SessionSearchOptions, 'signal'>,
  ): Promise<SessionSearchWithinResult> {
    return { sessionId: query.sessionId, items: FakeSearch.matches, hasMore: false, complete: true }
  }
}

function fakeAgent(session: Session): Agent {
  return { id: session.id, session } as unknown as Agent
}

async function createSession(ctx: Context, id: string, cwd?: string, createdAt = 1): Promise<Session> {
  return await createLiveSession(ctx, {
    id: brandString<SessionIdValue>(id),
    meta: {
      createdAt,
      ...(cwd === undefined ? {} : { cwd }),
    },
  } as never)
}

interface ToolStep {
  readonly user: string
  readonly assistant?: string
  readonly tool?: {
    readonly name: string
    readonly args: string
    readonly result: string
    readonly isError?: boolean
  }
}

/** Append one settled turn to a live session with the canonical surface shape. */
function appendTurn(session: Session, turn: number, step: ToolStep): void {
  const callId = brandString<ToolCallId>('call-' + session.id + '-' + String(turn))
  session.append('turn/start', { turn })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: step.user }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  session.append('step/start', { turn, step: 1 })
  if (turn === 1) {
    session.append('request/header', {
      header: { config: { provider: 'mock', model: 'mock' } },
      reason: 'initial',
    })
  }
  if (step.assistant !== undefined || step.tool !== undefined) {
    const content: Array<Record<string, unknown>> = []
    if (step.assistant !== undefined) content.push({ type: 'text', text: step.assistant })
    if (step.tool !== undefined) content.push({ type: 'tool-call', id: callId, name: step.tool.name, arguments: step.tool.args })
    session.append('assistant/message', {
      stream: [],
      turn,
      step: 1,
      message: createMessage({
        role: 'assistant',
        content: content as never,
        source: { kind: 'model', provider: 'mock', model: 'mock' },
      }),
    }, { surfaceOp: 'append' })
  }
  if (step.tool !== undefined) {
    session.append('tool/call', { turn, step: 1, callId, name: step.tool.name, arguments: step.tool.args })
    session.append('tool/result', {
      turn,
      step: 1,
      message: createToolResultMessage({
        callId,
        content: [{ type: 'text', text: step.tool.result }],
        isError: step.tool.isError === true,
      }),
    }, { surfaceOp: 'append' })
  }
  session.append('step/end', { turn, step: 1 })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

interface MountOptions {
  readonly config?: Record<string, unknown>
  readonly daybreak?: unknown
}

async function mount(options: MountOptions = {}): Promise<MountedContext> {
  const root = await mkdtemp(join(tmpdir(), 'sm-host-'))
  const ctx = new Context()
  const dispose = async (): Promise<void> => {
    await ctx.fiber.dispose().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
  activeContexts.push({ ctx, fiber: ctx.fiber, root, dispose })
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(FakeQuery)
  await ctx.plugin(FakeSearch)
  if (options.daybreak !== undefined) {
    ctx.reflect.provide('daybreakSentinel', options.daybreak)
  }
  const fiber = await ctx.plugin(SessionMemory, {
    stateDir: join(root, 'state'),
    ...(options.config ?? {}),
  } as never)
  return { ctx, fiber, root, dispose }
}

let callCounter = 0
async function call(
  ctx: Context,
  name: string,
  args: unknown,
  caller: Session,
): Promise<ToolExecutionResult> {
  const pipeline = new ToolExecutionPipeline(ctx, {
    get: (toolName: string, scope: never, toolStep?: { declares(tool: unknown): boolean }) => {
      const tool = ctx.tools.get(toolName, scope)
      return tool !== undefined && (toolStep?.declares(tool) ?? true) ? tool : undefined
    },
  } as never)
  const input = {
    name,
    arguments: args,
    callId: brandString<ToolCallId>('sm-call-' + String(++callCounter)),
    signal: new AbortController().signal,
    agent: fakeAgent(caller),
  }
  const prepared = await pipeline.prepare(input as never)
  const outcome = prepared.kind === 'dispatch' ? await pipeline.dispatch(prepared.exec) : prepared
  return await pipeline.complete(prepared.exec, outcome) as never
}

function textOf(result: ToolExecutionResult): string {
  return result.content.map(block => block.type === 'text' ? block.text : '').join('\n')
}

function errorCode(result: ToolExecutionResult): string | undefined {
  return result.isError ? result.error.info?.code : undefined
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const started = Date.now()
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out')
    await new Promise<void>(resolve => { setTimeout(resolve, 10) })
  }
}

describe('session-memory registration and schemas', () => {
  it('registers two Chinese read-only tools, keeps schemas stable, and disposes them', async () => {
    const mounted = await mount()
    const names = mounted.ctx.tools.getAll().map(schema => schema.name)
    expect(names).toContain('session_recall')
    expect(names).toContain('session_memory_list')
    expect(names).not.toContain('session_list')
    const recall = mounted.ctx.tools.get('session_recall')
    expect(recall?.host).toBe('independent')
    expect(recall?.parameters.required).toContain('action')
    expect(JSON.stringify(recall?.parameters ?? {})).toContain('"action"')
    expect(JSON.stringify(recall?.parameters ?? {})).toContain('"directory"')
    expect(recall?.isConcurrencySafe?.({ action: 'directory' })).toBe(true)
    expect(recall?.presentCall?.({ action: 'read', page: 3 }))
      .toEqual({ card: 'generic', kind: 'read', title: '会话回忆：读取第 3 页', rawInput: { action: 'read', page: 3 } })
    expect(recall?.presentCall?.({ action: 'search', query: '鲸鱼', session_id: 's2' }))
      .toEqual({ card: 'generic', kind: 'search', title: '会话回忆：搜索「鲸鱼」（会话 s2）', rawInput: { action: 'search', query: '鲸鱼', session_id: 's2' } })
    expect(mounted.ctx.tools.get('session_memory_list')?.presentCall?.({ page: 2 }))
      .toEqual({ card: 'generic', kind: 'search', title: '列出可读会话（第 2 页）', rawInput: { page: 2 } })
    expect(mounted.ctx.tools.get('session_recall')?.output.render({}, '文本')).toEqual([{ type: 'text', text: '文本' }])
    await mounted.fiber.dispose()
    expect(mounted.ctx.tools.getAll().map(schema => schema.name)).not.toContain('session_recall')
    expect(mounted.ctx.tools.getAll().map(schema => schema.name)).not.toContain('session_memory_list')
  })

  it('registers Chinese display names through optional relentiessSword and disposes them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sm-names-'))
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx)
      await ctx.plugin(FakeQuery)
      const names = new Map<string, string>()
      let disposed = 0
      ;(ctx as unknown as { provide(key: string, value: unknown): void }).provide('relentlessSword', {
        registerToolName(toolId: string, nameZh: string): () => void {
          names.set(toolId, nameZh)
          return () => { names.delete(toolId); disposed += 1 }
        },
      })
      const fiber = await ctx.plugin(SessionMemory, { stateDir: join(root, 'state') } as never)
      expect(Object.fromEntries(names)).toEqual({ session_recall: '会话回忆', session_memory_list: '列出会话' })
      await fiber.dispose()
      expect(names.size).toBe(0)
      expect(disposed).toBe(2)
    } finally {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it('rejects invalid config before registering anything', async () => {
    const mounted = await mount()
    const rejected = async (config: unknown): Promise<string> => {
      try {
        await SessionMemory.apply(mounted.ctx, config as never)
        return ''
      } catch (error: unknown) {
        return error instanceof Error ? error.message : String(error)
      }
    }
    expect(await rejected({ stateDir: '' })).toContain('stateDir')
    expect(await rejected({ stateDir: mounted.root, turnsPerPage: 1 })).toContain('turnsPerPage')
    expect(await rejected({ stateDir: mounted.root, pageChars: 1 })).toContain('pageChars')
    expect(new SessionMemory.Config({ stateDir: mounted.root } as never)).toMatchObject({ turnsPerPage: 8, pageChars: 4000, summaryWaitMs: 1200 })
  })
})

describe('session page directory, summaries, and reading', () => {
  it('lists paginated directory with summaries and reads page/turn without tool-result bodies', async () => {
    const mounted = await mount({ config: { turnsPerPage: 4, directoryPageSize: 2, summaryWaitMs: 50 } })
    const caller = await createSession(mounted.ctx, 'page-caller', '/work')
    for (let turn = 1; turn <= 12; turn += 1) {
      const bigResult = 'R'.repeat(4000)
      appendTurn(caller, turn, {
        user: turn === 3 ? '请查一下蓝鲸鱼的古老记录' : '第' + String(turn) + '轮的问题',
        assistant: '第' + String(turn) + '轮的回答' + (turn === 3 ? '，蓝鲸鱼在深海。' : ''),
        ...(turn === 3 ? { tool: { name: 'weird_search', args: '{"query":"蓝鲸鱼"}', result: bigResult } } : {}),
      })
    }
    const result = await call(mounted.ctx, 'session_recall', { action: 'directory' }, caller)
    expect(result.isError).toBe(false)
    const directory = textOf(result)
    expect(directory).toContain('分页目录')
    expect(directory).toContain('第1页')
    expect(directory).toContain('第2页')
    expect(directory).not.toContain('第3页｜')
    expect(directory).toContain('from_page=3')
    const directoryPage3 = textOf(await call(mounted.ctx, 'session_recall', { action: 'directory', from_page: 3 }, caller))
    expect(directoryPage3).toContain('第3页')
    expect(directoryPage3).not.toContain('第1页｜')

    const pageRead = textOf(await call(mounted.ctx, 'session_recall', { action: 'read', page: 1 }, caller))
    expect(pageRead).toContain('第 1 页')
    expect(pageRead).toContain('用户：第1轮的问题')
    expect(pageRead).toContain('助手：第1轮的回答')
    expect(pageRead).not.toContain('RRRRRRRR')
    const turnRead = textOf(await call(mounted.ctx, 'session_recall', { action: 'read', turn: 3 }, caller))
    expect(turnRead).toContain('轮 3')
    expect(turnRead).toContain('蓝鲸鱼的古老记录')
    expect(turnRead).toContain('工具调用：weird_search')
    expect(turnRead).toContain('结果 4000 字已省略')
    expect(turnRead).not.toContain('RRRRRRRR')
    const currentRead = textOf(await call(mounted.ctx, 'session_recall', { action: 'read' }, caller))
    expect(currentRead).toContain('第 3 页')
    expect(currentRead).toContain('第12轮的问题')
    const missingPage = textOf(await call(mounted.ctx, 'session_recall', { action: 'read', page: 99 }, caller))
    expect(missingPage).toContain('没有第 99 页')
  })

  it('uses the cached summary for an exact page hash and ignores stale cache entries', async () => {
    const mounted = await mount({ config: { turnsPerPage: 8, summaryWaitMs: 20 } })
    const caller = await createSession(mounted.ctx, 'cache-caller', '/work')
    for (let turn = 1; turn <= 4; turn += 1) {
      appendTurn(caller, turn, { user: '缓存问题' + String(turn), assistant: '缓存回答' + String(turn) })
    }
    const events = await caller.readEvents()
    const pages = buildSessionPages(events, { turnsPerPage: 8, pageChars: 4000 })
    expect(pages.length).toBe(1)
    const storaed = {
      version: 1,
      sessions: {
        'cache-caller': {
          summares: {
            [pageContentHash(pages[0]!)]: { key: pageContentHash(pages[0]!), summary: '预置摘要：这一页缓存了', updatedAt: 1 },
          },
        },
      },
    }
    const stateDir = join(mounted.root, 'state')
    await writeFileText(join(stateDir, 'summaries.json'), JSON.stringify(storaed))
    // Remount the plugin on the same stateDir to load the persisted cache.
    await mounted.fiber.dispose()
    await mounted.ctx.plugin(SessionMemory, { stateDir, turnsPerPage: 8, summaryWaitMs: 20 } as never)
    const directory = textOf(await call(mounted.ctx, 'session_recall', { action: 'directory' }, caller))
    expect(directory).toContain('预置摘要：这一页缓存了')
    const readPage = textOf(await call(mounted.ctx, 'session_recall', { action: 'read', page: 1 }, caller))
    expect(readPage).toContain('摘要：预置摘要：这一页缓存了')
    appendTurn(caller, 5, { user: '新变化的问题', assistant: '新变化的回答' })
    const afterChange = textOf(await call(mounted.ctx, 'session_recall', { action: 'read', page: 1 }, caller))
    expect(afterChange).not.toContain('摘要：预置摘要：这一页缓存了')
    expect(afterChange).toContain('第 1 页')
  })
})

async function writeFileText(path: string, content: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true }).catch(() => undefined)
  await writeFile(path, content, 'utf8')
}

describe('session search and session list authorization', () => {
  it('searches with the text scan fallback and groups indexed hits by page', async () => {
    const mounted = await mount()
    const caller = await createSession(mounted.ctx, 'search-caller', '/work')
    for (let turn = 1; turn <= 9; turn += 1) {
      appendTurn(caller, turn, {
        user: turn === 7 ? '这里有蓝鲸鱼吗' : '普通问题' + String(turn),
        assistant: turn === 7 ? '蓝鲸鱼出现了' : '普通回答' + String(turn),
      })
    }
    const fallback = textOf(await call(mounted.ctx, 'session_recall', { action: 'search', query: '蓝鲸鱼' }, caller))
    expect(fallback).toContain('命中 1 页')
    expect(fallback).toContain('第1页')
    expect(fallback).toContain('蓝鲸鱼')
    const none = textOf(await call(mounted.ctx, 'session_recall', { action: 'search', query: '不存在的词儿' }, caller))
    expect(none).toContain('没有在会话')
    const noQuery = await call(mounted.ctx, 'session_recall', { action: 'search' }, caller)
    expect(noQuery.isError).toBe(true)
    expect(errorCode(noQuery)).toBe('SESSION_MEMORY_INVALID_ARGS')

    // Indexed path: one hit in page 1 and one in page 3 (turn 7 belongs to page 2 with 4 turns/page, so use 3 and 7 for two groups).
    const events = await caller.readEvents()
    const pages = buildSessionPages(events, { turnsPerPage: 8, pageChars: 4000 })
    expect(pages.length).toBe(2)
    FakeSearch.enabled = true
    FakeSearch.matches = [
      { field: 'prompt', seq: SessionSeq(2), time: 2, snippet: '第一页的命中片段', highlights: [] },
      { field: 'response', seq: SessionSeq(pages[1]!.seqFrom), time: 3, snippet: '第二页的命中片段', highlights: [] },
    ]
    const indexed = textOf(await call(mounted.ctx, 'session_recall', { action: 'search', query: '蓝鲸鱼' }, caller))
    expect(indexed).toContain('命中 2 页')
    expect(indexed).toContain('[用户')
    expect(indexed).toContain('第一页的命中片段')
    expect(indexed).toContain('第二页的命中片段')
    FakeSearch.enabled = false
  })

  it('uses the session group as the exclusive boundary when joined, and cwd otherwise, for list and recall', async () => {
    const group = {
      sessionList: async (callerId: string) => callerId === 'group-caller'
        ? [
          { sessionId: 'group-caller', title: '群里的我', groupName: '鲸鱼群' },
          { sessionId: 'group-mate', title: '群友一', groupName: '鲸鱼群' },
          { sessionId: 'group-mate-2', title: '群友二', groupName: '鲸鱼群' },
        ]
        : callerId === 'ungrouped-caller'
          ? [{ sessionId: 'ungrouped-caller', title: '未入群的我' }]
          : [],
    }
    const mounted = await mount({ daybreak: group })
    const caller = await createSession(mounted.ctx, 'group-caller', '/work')
    const cwdMate = await createSession(mounted.ctx, 'cwd-mate', '/work')
    const groupMate = await createSession(mounted.ctx, 'group-mate', '/elsewhere')
    const groupMate2 = await createSession(mounted.ctx, 'group-mate-2', '/third')
    const stranger = await createSession(mounted.ctx, 'stranger', '/other')
    appendTurn(caller, 1, { user: '我是调用者', assistant: '收到' })
    appendTurn(cwdMate, 1, { user: '同目录但不在群', assistant: '同目录回答' })
    appendTurn(groupMate, 1, { user: '群组会话', assistant: '群组回答' })
    appendTurn(groupMate2, 1, { user: '群组二号', assistant: '群组二号回答' })
    appendTurn(stranger, 1, { user: '外面的人', assistant: '外面回答' })

    const listed = textOf(await call(mounted.ctx, 'session_memory_list', {}, caller))
    expect(listed).toContain('group-caller')
    expect(listed).toContain('group-mate')
    expect(listed).toContain('group-mate-2')
    expect(listed).toContain('同群组:鲸鱼群')
    expect(listed).not.toContain('cwd-mate')
    expect(listed).not.toContain('stranger')
    const listedPage2 = textOf(await call(mounted.ctx, 'session_memory_list', { page: 2, limit: 2 }, caller))
    expect(listedPage2).toContain('本页第 3–3 个')

    const cwdDenied = await call(mounted.ctx, 'session_recall', { action: 'directory', session_id: 'cwd-mate' }, caller)
    expect(errorCode(cwdDenied)).toBe('SESSION_MEMORY_UNAUTHORIZED')
    expect(textOf(cwdDenied)).toContain('会话群组')
    const groupDirectory = await call(mounted.ctx, 'session_recall', { action: 'directory', session_id: 'group-mate' }, caller)
    expect(groupDirectory.isError).toBe(false)
    expect(textOf(groupDirectory)).toContain('群组会话')
    expect(errorCode(await call(mounted.ctx, 'session_recall', { action: 'directory', session_id: 'stranger' }, caller))).toBe('SESSION_MEMORY_UNAUTHORIZED')
    expect(errorCode(await call(mounted.ctx, 'session_recall', { action: 'directory', session_id: 'no-such-session' }, caller))).toBe('SESSION_MEMORY_UNAUTHORIZED')

    // daybreak present but the caller is not in any group: same-cwd sessions remain readable.
    const ungroupedCaller = await createSession(mounted.ctx, 'ungrouped-caller', '/work')
    const ungroupedMate = await createSession(mounted.ctx, 'ungrouped-mate', '/work')
    appendTurn(ungroupedCaller, 1, { user: '未入群调用者', assistant: '回答' })
    appendTurn(ungroupedMate, 1, { user: '同目录的伙伴', assistant: '回答' })
    const ungroupedList = textOf(await call(mounted.ctx, 'session_memory_list', {}, ungroupedCaller))
    expect(ungroupedList).toContain('ungrouped-mate')
    const ungroupedRead = await call(mounted.ctx, 'session_recall', { action: 'directory', session_id: 'ungrouped-mate' }, ungroupedCaller)
    expect(ungroupedRead.isError).toBe(false)
    expect(textOf(ungroupedRead)).toContain('同目录的伙伴')
    expect(errorCode(await call(mounted.ctx, 'session_recall', { action: 'directory', session_id: 'group-mate' }, ungroupedCaller))).toBe('SESSION_MEMORY_UNAUTHORIZED')

    // Without daybreak-sentinel the group membership is unknown; cwd sessions stay readable, other-cwd sessions are not.
    await mounted.dispose()
    const standalone = await mount()
    const sCaller = await createSession(standalone.ctx, 'group-caller', '/work')
    const sMate = await createSession(standalone.ctx, 'std-mate', '/work')
    await createSession(standalone.ctx, 'group-mate', '/elsewhere')
    appendTurn(sCaller, 1, { user: '独立调用者', assistant: '回答' })
    appendTurn(sMate, 1, { user: '独立同目录', assistant: '回答' })
    const stdList = textOf(await call(standalone.ctx, 'session_memory_list', {}, sCaller))
    expect(stdList).toContain('std-mate')
    expect(textOf(await call(standalone.ctx, 'session_recall', { action: 'directory', session_id: 'std-mate' }, sCaller))).toContain('独立同目录')
    expect(errorCode(await call(standalone.ctx, 'session_recall', { action: 'directory', session_id: 'group-mate' }, sCaller))).toBe('SESSION_MEMORY_UNAUTHORIZED')
    const noCwdSession = await createSession(standalone.ctx, 'no-cwd', undefined)
    appendTurn(noCwdSession, 1, { user: '无目录会话', assistant: '回答' })
    const noCwdCaller = await createSession(standalone.ctx, 'no-cwd-caller', undefined)
    appendTurn(noCwdCaller, 1, { user: '无目录调用者', assistant: '回答' })
    expect(errorCode(await call(standalone.ctx, 'session_recall', { action: 'directory', session_id: 'no-cwd' }, noCwdCaller))).toBe('SESSION_MEMORY_UNAUTHORIZED')
    expect(textOf(await call(standalone.ctx, 'session_recall', { action: 'directory' }, noCwdCaller))).toContain('无目录调用者')
  })
})


describe('post-compaction session directory prompt', () => {
  it('injects the guide and, after compaction, one directory section; removes both on dispose', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sm-compact-'))
    const project = join(root, 'project-a')
    const ctx = new Context()
    const disposeAll = async (): Promise<void> => {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
    activeContexts.push({ ctx, fiber: ctx.fiber, root, dispose: disposeAll })
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    await ctx.plugin(FakeQuery)
    const harness = await mountAgentLoopTestHarness(ctx)
    const alpha = await harness.create(brandString<SessionIdValue>('compaction-alpha'), { provider: 'mock', model: 'mock' }, { cwd: project })
    for (let turn = 1; turn <= 6; turn += 1) {
      appendTurn(alpha.session, turn, { user: '压缩前的问题' + String(turn), assistant: '压缩前的回答' + String(turn) })
    }
    const fiber = await ctx.plugin(SessionMemory, { stateDir: join(root, 'state'), turnsPerPage: 3, summaryWaitMs: 20 } as never)
    const assemble = async (): Promise<{ sections: readonly { name: string; text?: string }[] }> =>
      await ctx.systemPrompt.assemble(assembleContextFor(alpha)) as never
    const sectionText = async (name: string): Promise<string> => {
      const section = (await assemble()).sections.find(item => item.name === name)
      return section?.text ?? ''
    }
    await waitFor(async () => (await sectionText(SESSION_MEMORY_GUIDE_SECTION_NAME)).includes('会话记忆'))
    expect(await sectionText(SESSION_MEMORY_GUIDE_SECTION_NAME)).toBe(SESSION_MEMORY_GUIDE_TEXT)
    expect(await sectionText(SESSION_MEMORY_DIRECTORY_SECTION_NAME)).toBe('')

    const nodes = alpha.session.surface.nodes
    const start = nodes[0] ?? SessionSeq(0)
    const end = nodes[nodes.length - 1] ?? start
    const compactionId = CompactionId('compact-test')
    alpha.session.append('compaction/start', { compactionId, turn: null })
    alpha.session.append('compaction/summary', {
      compactionId,
      summary: [],
      shadowedRange: { start, end },
      shadowedSeqs: [],
      shadowedTokenCount: 0,
      provider: 'mock',
      model: 'mock',
    })
    alpha.session.append('compaction/end', { compactionId, turn: null })
    await waitFor(async () => (await sectionText(SESSION_MEMORY_DIRECTORY_SECTION_NAME)).includes('压缩前的会话记录目录'), 6000)
    const directory = await sectionText(SESSION_MEMORY_DIRECTORY_SECTION_NAME)
    expect(directory).toContain('第1页')
    expect(directory).toContain('第2页')
    expect(directory).toContain('轮1–3')
    expect(directory).toContain('session_recall')
    // Later ordinary turns do not re-inject or regenerate the directory section.
    appendTurn(alpha.session, 7, { user: '压缩后的新问题', assistant: '压缩后的新回答' })
    await new Promise<void>(resolve => { setTimeout(resolve, 80) })
    expect(await sectionText(SESSION_MEMORY_DIRECTORY_SECTION_NAME)).toBe(directory)

    await fiber.dispose()
    const afterDispose = (await assemble()).sections.find(item => item.name === SESSION_MEMORY_DIRECTORY_SECTION_NAME)
    expect(afterDispose?.text ?? '').toBe('')
    await disposeAll()
  })
})
