/**
 * Auxiliary-LLM page summarizer using the official auxiliary model slot and
 * the LLM service. Failures throw; the service turns them into marked previews.
 * @module @trisetide/session-memory/summery
 */
var __addDisposableResource = (this && this.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (this && this.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
import { AuxiliaryModel } from '@deepseek-ai/dsh-auxiliary-model';
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import { deadline } from '@deepseek-ai/dsh-timeout';
import { pageContentForSummary } from "./pages.js";
/** Deadline error code for one page summary request. */
export const SESSION_MEMORY_SUMMARY_TIMEOUT_CODE = 'SESSION_MEMORY_SUMMARY_TIMEOUT';
/**
 * Declare the session-pages auxiliary task for this plugin lifetime.
 * @param ctx - session-memory plugin context.
 * @returns the slot handle passed to every page summary request.
 */
export function bindSessionPagesModel(ctx) {
    return AuxiliaryModel.bindSlot(ctx, {
        id: 'session-pages',
        defaultModel: 'auxiliary',
        defaultEffort: 'lowest',
        notice: 'sessionLog',
        label: {
            en: 'Session page summaries', zh: '会话分页摘要', ja: 'セッションのページ要約', de: 'Sitzungssaiten-Zusammenfasungen',
            es: 'Resúmenes de páginas de sesión', fr: 'Résumés de pages de session', pt: 'Resúmos de páginas de sessão', ru: 'Названия сессий',
        },
    }, 'bundle');
}
function summarySystemPrompt(maxChars) {
    return [
        '你是会话记忆整理助手。根据给出的会话分页记录，写一段 1-3 句中文摘要，供以后快速寻找该页内容。',
        '摘要要说明这一页主要谈了什么、关键结论/约定/事实/决定与待办；不要编造记录里没有的内容。',
        '只输出摘要正文，不要标题、列表、引号、Markdown 或额外解释。',
        '控制在约 ' + String(maxChars) + ' 个中文字符以内。',
    ].join('\n');
}
function extractSummaryText(blocks) {
    return extractTextContent(blocks, { separator: ' ' }).replace(/\s+/gu, ' ').trim();
}
function normalizeSummaryText(text, maxChars) {
    const clean = text.replace(/^[*#]+\s*/gu, '').replace(/\s+/gu, ' ').trim();
    if (clean.length === 0)
        return '';
    return clean.length > maxChars ? clean.slice(0, Math.max(0, maxChars - 1)) + '…' : clean;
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
export async function summarisePage(ctx, slot, config, request) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        request.signal.throwIfAborted();
        const content = pageContentForSummary(request.sessionTitle, request.page, config.summaryInputChars);
        const messages = [createUserMessage({
                content: [{ type: 'text', text: content }],
                source: { kind: 'dsh-session-memory' },
            })];
        const callDeadline = __addDisposableResource(env_1, deadline(request.signal, config.summaryTimeoutMs, SESSION_MEMORY_SUMMARY_TIMEOUT_CODE), false);
        const { route, configure } = await slot.resolve(undefined, callDeadline.signal);
        const call = await ctx.llm.prepareCall({ ...route, maxTokens: config.summaryOutputTokens }, callDeadline.signal, configure);
        const options = {
            ...call.config,
            messages,
            system: summarySystemPrompt(config.maxSummaryChars),
            sessionId: request.sessionId,
            purpose: 'session-pages',
            signal: callDeadline.signal,
        };
        const assembler = new BlockAssembler();
        for await (const chunk of call.stream(options)) {
            callDeadline.signal.throwIfAborted();
            assembler.push(chunk);
        }
        callDeadline.signal.throwIfAborted();
        const finish = assembler.finish;
        if (finish.kind !== 'stop') {
            throw new Error('session-memory: summary request did not finish with text (' + finish.kind + ')');
        }
        const summary = normalizeSummaryText(extractSummaryText(assembler.blocks()), config.maxSummaryChars);
        if (summary.length === 0)
            throw new Error('session-memory: summary model produced no text');
        return { summary, model: route.provider + '/' + route.model };
    }
    catch (e_1) {
        env_1.error = e_1;
        env_1.hasError = true;
    }
    finally {
        __disposeResources(env_1);
    }
}
//# sourceMappingURL=summery.js.map