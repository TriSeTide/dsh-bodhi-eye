/**
 * Auxiliary-LLM page summarizer using the official auxiliary model slot and
 * the LLM service. Failures throw; the service turns them into marked previews.
 * @module @trisetide/session-memory/summery
 */

import type { Context } from '@deepseek-ai/cordis'
import { AuxiliaryModel, type AuxiliarySlot } from '@deepseek-ai/dsh-auxiliary-model'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed, ContentBlock, GenerateOptions, Message } from '@deepseek-ai/dsh-llm'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import { deadline } from '@deepseek-ai/dsh-timeout'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ResolvedConfig } from './config.ts'
import { pageContentForSummary, type SessionPage } from './pages.ts'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'session-pages': true
  }
  interface MessageSourceMap {
    'dsh-session-memory': { kind: 'dsh-session-memory' } & ContextFormed
  }
}

/** Deadline error code for one page summary request. */
export const SESSION_MEMORY_SUMMARY_TIMEOUT_CODE = 'SESSION_MEMORY_SUMMARY_TIMEOUT'

/** Model result of one page summary request. */
export interface PageSummaryResponse {
  /** Normalized summary text. */
  readonly summary: string
  /** Exact model route when the request was answered. */
  readonly model?: string
}

/** One page summary request. */
export interface PageSummaryRequest {
  readonly sessionId: SessionId
  readonly sessionTitle: string
  readonly page: SessionPage
  readonly signal: AbortSignal
}

/**
 * Declare the session-pages auxiliary task for this plugin lifetime.
 * @param ctx - session-memory plugin context.
 * @returns the slot handle passed to every page summary request.
 */
export function bindSessionPagesModel(ctx: Context): AuxiliarySlot {
  return AuxiliaryModel.bindSlot(ctx, {
    id: 'session-pages',
    defaultModel: 'auxiliary',
    defaultEffort: 'lowest',
    notice: 'sessionLog',
    label: {
      en: 'Session page summaries', zh: '会话分页摘要', ja: 'セッションのページ要約', de: 'Sitzungssaiten-Zusammenfasungen',
      es: 'Resúmenes de páginas de sesión', fr: 'Résumés de pages de session', pt: 'Resúmos de páginas de sessão', ru: 'Названия сессий',
    },
  }, 'bundle')
}

function summarySystemPrompt(maxChars: number): string {
  return [
    '你是会话记忆整理助手。根据给出的会话分页记录，写一段 1-3 句中文摘要，供以后快速寻找该页内容。',
    '摘要要说明这一页主要谈了什么、关键结论/约定/事实/决定与待办；不要编造记录里没有的内容。',
    '只输出摘要正文，不要标题、列表、引号、Markdown 或额外解释。',
    '控制在约 ' + String(maxChars) + ' 个中文字符以内。',
  ].join('\n')
}

function extractSummaryText(blocks: readonly ContentBlock[]): string {
  return extractTextContent(blocks, { separator: ' ' }).replace(/\s+/gu, ' ').trim()
}

function normalizeSummaryText(text: string, maxChars: number): string {
  const clean = text.replace(/^[*#]+\s*/gu, '').replace(/\s+/gu, ' ').trim()
  if (clean.length === 0) return ''
  return clean.length > maxChars ? clean.slice(0, Math.max(0, maxChars - 1)) + '…' : clean
}

/**
 * Request one page summary through the selected auxiliary model.
 * @param ctx - context exposing the registered LLM service.
 * @param slot - bound session-pages auxiliary slot.
 * @param config - resolved session-memory configuration.
 * @param request - target session, page snapshot, and cancellation.
 * @returns the summary text and exact model route.
 * @throws when input bounds, route preparation, the deadline, or an operational finish failure occurs.
 */
export async function summarisePage(
  ctx: Context,
  slot: AuxiliarySlot,
  config: ResolvedConfig,
  request: PageSummaryRequest,
): Promise<PageSummaryResponse> {
  request.signal.throwIfAborted()
  const content = pageContentForSummary(request.sessionTitle, request.page, config.summaryInputChars)
  const messages: Message[] = [createUserMessage({
    content: [{ type: 'text', text: content }],
    source: { kind: 'dsh-session-memory' },
  })]
  using callDeadline = deadline(request.signal, config.summaryTimeoutMs, SESSION_MEMORY_SUMMARY_TIMEOUT_CODE)
  const { route, configure } = await slot.resolve(undefined, callDeadline.signal)
  const call = await ctx.llm.prepareCall({ ...route, maxTokens: config.summaryOutputTokens }, callDeadline.signal, configure)
  const options: GenerateOptions = {
    ...call.config,
    messages,
    system: summarySystemPrompt(config.maxSummaryChars),
    sessionId: request.sessionId,
    purpose: 'session-pages',
    signal: callDeadline.signal,
  }
  const assembler = new BlockAssembler()
  for await (const chunk of call.stream(options)) {
    callDeadline.signal.throwIfAborted()
    assembler.push(chunk)
  }
  callDeadline.signal.throwIfAborted()
  const finish = assembler.finish
  if (finish.kind !== 'stop') {
    throw new Error('session-memory: summary request did not finish with text (' + finish.kind + ')')
  }
  const summary = normalizeSummaryText(extractSummaryText(assembler.blocks()), config.maxSummaryChars)
  if (summary.length === 0) throw new Error('session-memory: summary model produced no text')
  return { summary, model: route.provider + '/' + route.model }
}
