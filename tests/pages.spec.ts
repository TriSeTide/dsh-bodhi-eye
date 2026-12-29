import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { AuxiliarySlot } from '@deepseek-ai/dsh-auxiliary-model'
import { SessionSeq, type SessionEvent, type SessionId as SessionIdValue } from '@deepseek-ai/dsh-session'
import { buildSessionPages, pageContentHash, pagePreview, searchPagesByText } from '../src/pages.ts'
import { resolveConfig, type ResolvedConfig } from '../src/config.ts'
import { SummaryStore } from '../src/state.ts'
import { summarisePage } from '../src/summery.ts'

async function* mockChunks(text: string) {
  yield { type: 'text-delta', index: 0, text } as never
  yield { type: 'finish', reason: { kind: 'stop' } } as never
}

function rawEvent(seq: number, type: string, data: unknown, surfaceOp?: unknown): SessionEvent {
  return {
    seq: SessionSeq(seq),
    time: 1000 + seq,
    type,
    data,
    ...(surfaceOp === undefined ? {} : { surfaceOp }),
  } as unknown as SessionEvent
}

function pageEvents(): SessionEvent[] {
  return [
    rawEvent(0, 'turn/start', { turn: 1 }),
    rawEvent(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '第一问' }] }, 'append'),
    rawEvent(2, 'assistant/message', { message: { content: [{ type: 'text', text: '第一答' }] } }, 'append'),
    rawEvent(3, 'turn/start', { turn: 2 }),
    rawEvent(4, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '第二问' }] }, 'append'),
    rawEvent(5, 'assistant/message', { message: { content: [{ type: 'text', text: '第二答' }] } }, 'append'),
    rawEvent(6, 'tool/call', { callId: 'c1', name: 'wiki_search', arguments: '{"query":"鲸鱼"}' }),
    rawEvent(7, 'tool/result', { message: { toolCallId: 'c1', content: [{ type: 'text', text: '巨大结果'.repeat(1000) }], isError: false } }, 'append'),
    rawEvent(8, 'turn/start', { turn: 3 }),
    rawEvent(9, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '第三问' }] }, 'append'),
    rawEvent(10, 'assistant/message', { message: { content: [{ type: 'text', text: '第三答' }] } }, 'append'),
    // A compaction replacement user message must not become a visible user prompt.
    rawEvent(11, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '压缩摘要替代消息' }] }, { op: 'replace', startSeq: 0, endSeq: 10 }),
    rawEvent(12, 'turn/start', { turn: 4 }),
    rawEvent(13, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '第四问' }] }, 'append'),
    rawEvent(14, 'assistant/message', { message: { content: [{ type: 'text', text: '第四答' }, { type: 'reasoning', text: '内心思考' }] } }, 'append'),
    rawEvent(15, 'user/message', { source: { kind: 'system' }, content: [{ type: 'text', text: '注入的上下文' }] }, 'append'),
  ]
}

describe('session page model', () => {
  it('splits pages by turn budget, keeps tool summaries only, and excludes replaced or injected messages', () => {
    const pages = buildSessionPages(pageEvents(), { turnsPerPage: 2, pageChars: 999999 })
    expect(pages.length).toBe(2)
    expect(pages[0]!.turnFrom).toBe(1)
    expect(pages[0]!.turnTo).toBe(2)
    expect(pages[0]!.closed).toBe(true)
    expect(pages[1]!.turnFrom).toBe(3)
    expect(pages[1]!.turnTo).toBe(4)
    expect(pages[1]!.closed).toBe(false)
    const items = pages[0]!.turns[1]!.items
    expect(items.some(item => item.kind === 'tool')).toBe(true)
    expect(JSON.stringify(pages)).not.toContain('巨大结果')
    expect(JSON.stringify(pages)).not.toContain('压缩摘要替代消息')
    expect(JSON.stringify(pages)).not.toContain('注入的上下文')
    expect(JSON.stringify(pages)).not.toContain('内心思考')
    expect(JSON.stringify(pages)).toContain('wiki_search')
    expect(pageContentHash(pages[0]!)).toBe(pageContentHash(pages[0]!))
    const changed = buildSessionPages(pageEvents().map(event => event.type === 'user/message' && event.seq === 1
      ? rawEvent(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '改了第一问' }] }, 'append')
      : event), { turnsPerPage: 2, pageChars: 999999 })
    expect(pageContentHash(changed[0]!)).not.toBe(pageContentHash(pages[0]!))
    expect(pagePreview(pages[0]!)).toContain('用户：第一问')
    expect(pagePreview(pages[0]!)).toContain('助手：第二答')
    expect(searchPagesByText(pages, '第三问').length).toBe(1)
    expect(searchPagesByText(pages, '不存在的词').length).toBe(0)
  })

  it('starts a new page when the character budget is reached', () => {
    const pages = buildSessionPages(pageEvents(), { turnsPerPage: 99, pageChars: 12 })
    expect(pages.length).toBeGreaterThan(1)
    for (const page of pages) expect(page.turns.length).toBeGreaterThan(0)
  })
})

describe('page summariser', () => {
  it('sends the page content and uses the auxiliary model stream answer', async () => {
    const pages = buildSessionPages(pageEvents(), { turnsPerPage: 2, pageChars: 999999 })
    const cfg: ResolvedConfig = resolveConfig({ stateDir: join(tmpdir(), 'sm-config-unused') } as never)
    let seenInput = ''
    let seenPurpose = ''
    const fakeCtx = {
      llm: {
        prepareCall: async (_route: unknown, _signal: unknown, _configure: unknown) => ({
          config: {},
          stream: (options: { readonly messages: readonly { readonly content: readonly { readonly text?: string }[] }[]; readonly purpose: string }) => {
            seenInput = options.messages[0]?.content[0]?.text ?? ''
            seenPurpose = options.purpose
            return mockChunks('这是一段模型写的摘要')
          },
        }),
      },
    } as never as Context
    const fakeSlot = {
      resolve: async () => ({ route: { provider: 'mock', model: 'mock-model' }, configure: () => ({}) }),
    } as never as AuxiliarySlot
    const response = await summarisePage(fakeCtx, fakeSlot, cfg, {
      sessionId: brandString<SessionIdValue>('summery-s1'),
      sessionTitle: '摘要测试会话',
      page: pages[0]!,
      signal: new AbortController().signal,
    })
    expect(response.summary).toBe('这是一段模型写的摘要')
    expect(response.model).toBe('mock/mock-model')
    expect(seenPurpose).toBe('bodhi-eye-pages')
    expect(seenInput).toContain('第一问')
    expect(seenInput).toContain('第二问')
    expect(seenInput).not.toContain('巨大结果')
  })

  it('persists summaries atomically and reloads them from stateDir', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sm-state-'))
    try {
      const store = new SummaryStore(root)
      await store.ready
      await store.put('sess-1', { key: 'hash-a', summary: '摘要甲', model: 'mock/mock', updatedAt: 10 })
      await store.put('sess-1', { key: 'hash-b', summary: '摘要乙', updatedAt: 11 })
      const restarted = new SummaryStore(root)
      await restarted.ready
      expect(restarted.get('sess-1', 'hash-a')?.summary).toBe('摘要甲')
      expect(restarted.get('sess-1', 'hash-a')?.model).toBe('mock/mock')
      expect(restarted.get('sess-1', 'hash-b')?.summary).toBe('摘要乙')
      expect(restarted.get('sess-1', 'missing')).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
