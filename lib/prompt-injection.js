/**
 * Agent-scoped system prompt sections for session-memory: one fixed Chinese
 * recall guidance and one compaction-time directory snapshot of this session.
 * @module @trisetide/session-memory/prompt-injection
 */
/** Section name of the fixed session-memory recall guidance. */
export const SESSION_MEMORY_GUIDE_SECTION_NAME = 'session-memory:guide';
/** Section order of the fixed guidance. */
export const SESSION_MEMORY_GUIDE_SECTION_ORDER = 415;
/** Replacement notice when the guidance text changes. */
export const SESSION_MEMORY_GUIDE_REPLACEMENT_NOTICE = 'The earlier session-memory recall guidance changed or no longer applies.';
/** Retirement notice when the plugin unmounts. */
export const SESSION_MEMORY_GUIDE_RETIREMENT_NOTICE = 'The earlier session-memory recall guidance no longer applies.';
/** Section name of the post-compaction session directory. */
export const SESSION_MEMORY_DIRECTORY_SECTION_NAME = 'session-memory:directory';
/** Section order of the post-compaction session directory. */
export const SESSION_MEMORY_DIRECTORY_SECTION_ORDER = 420;
/** Replacement notice when the compated directory changes. */
export const SESSION_MEMORY_DIRECTORY_REPLACEMENT_NOTICE = 'The earlier session-memory compated session directory changed or no longer applies.';
/** Retirement notice when the plugin unmounts. */
export const SESSION_MEMORY_DIRECTORY_RETIREMENT_NOTICE = 'The earlier session-memory compated session directory no longer applies.';
/** Fixed Chinese prompt telling the model how to use session_recall. */
export const SESSION_MEMORY_GUIDE_TEXT = [
    '## 会话记忆',
    '需要回忆本会话（或可读的其他会话）的细节时，用 session_recall：action="directory" 看分页目录与每页摘要；action="read" 用 page 或 turn 读原文；action="search" 搜关键词并按页命中。省略 session_id 即当前会话；若当前会话已加入 ElyH 会话群组，填同群组会话的 session_id 可读它们；未加入群组时，填同一工作目录（cwd 相同）会话的 session_id 可读它们（可先用 session_memory_list 列出可读会话）。上下文压缩后若丢失细节，先查这里；日常不必主动调用。',
].join('\n');
/** Keeps one guide section and one compaction directory section per live Agent. */
export class SessionMemoryPromptInjector {
    ctx;
    buildDirectory;
    agents = new Map();
    registrations = new Map();
    pending = new Map();
    started = false;
    disposed = false;
    constructor(ctx, buildDirectory) {
        this.ctx = ctx;
        this.buildDirectory = buildDirectory;
    }
    liveAgents() {
        try {
            const registry = this.ctx.get('agents');
            return registry?.list() ?? [];
        }
        catch {
            return [];
        }
    }
    disposeRegistration(registration) {
        for (const dispose of [registration.disposeGuide, registration.disposeDirectory]) {
            try {
                dispose();
            }
            catch { /* agent scope already released */ }
        }
    }
    ensureRegistration(agent) {
        if (this.disposed)
            return;
        const sessionId = String(agent.session.id);
        const existing = this.registrations.get(sessionId);
        if (existing !== undefined) {
            if (existing.agent === agent)
                return;
            this.registrations.delete(sessionId);
            this.disposeRegistration(existing);
        }
        let disposeGuide;
        try {
            disposeGuide = agent.ctx.systemPrompt.section({
                name: SESSION_MEMORY_GUIDE_SECTION_NAME,
                order: SESSION_MEMORY_GUIDE_SECTION_ORDER,
                text: () => SESSION_MEMORY_GUIDE_TEXT,
                interpolate: false,
                replacement: SESSION_MEMORY_GUIDE_REPLACEMENT_NOTICE,
                retirement: SESSION_MEMORY_GUIDE_RETIREMENT_NOTICE,
            });
            const disposeDirectory = agent.ctx.systemPrompt.section({
                name: SESSION_MEMORY_DIRECTORY_SECTION_NAME,
                order: SESSION_MEMORY_DIRECTORY_SECTION_ORDER,
                text: () => this.registrations.get(sessionId)?.directoryText ?? '',
                interpolate: false,
                replacement: SESSION_MEMORY_DIRECTORY_REPLACEMENT_NOTICE,
                retirement: SESSION_MEMORY_DIRECTORY_RETIREMENT_NOTICE,
            });
            this.registrations.set(sessionId, { agent, disposeGuide, disposeDirectory, directoryText: '' });
        }
        catch {
            if (disposeGuide !== undefined) {
                try {
                    disposeGuide();
                }
                catch { /* the Agent scope is already disposed */ }
            }
        }
    }
    async attach(agent) {
        if (this.disposed)
            return;
        const sessionId = String(agent.session.id);
        this.agents.set(sessionId, agent);
        const previous = this.pending.get(sessionId) ?? Promise.resolve();
        const job = previous.then(async () => {
            if (this.disposed || this.agents.get(sessionId) !== agent)
                return;
            this.ensureRegistration(agent);
            const text = await this.buildDirectory(sessionId);
            if (this.disposed || this.agents.get(sessionId) !== agent)
                return;
            const registration = this.registrations.get(sessionId);
            if (registration?.agent === agent)
                registration.directoryText = text;
        }).catch(() => undefined);
        this.pending.set(sessionId, job);
        await job;
        if (this.pending.get(sessionId) === job)
            this.pending.delete(sessionId);
    }
    /** Install Agent listeners and register sections for Agents already alive. */
    async start() {
        if (this.started || this.disposed)
            return;
        this.started = true;
        this.ctx.on('agent/created', ({ agent }) => { void this.attach(agent); });
        this.ctx.on('agent/disposed', ({ agent }) => { this.forget(String(agent.session.id)); });
        await this.refreshAll();
    }
    /** Recompute every live Agent's directory after a compaction or summary completion. */
    async refreshAll() {
        if (this.disposed)
            return;
        for (const agent of this.liveAgents())
            await this.attach(agent);
    }
    /** Recompute one Session's directory text while its Agent is live. */
    async refreshSession(sessionId) {
        if (this.disposed)
            return;
        const agent = this.liveAgents().find(candidate => String(candidate.session.id) === sessionId) ?? this.agents.get(sessionId);
        if (agent === undefined)
            return;
        await this.attach(agent);
    }
    /** Dispose one Agent's registrations and cached text. */
    forget(sessionId) {
        this.agents.delete(sessionId);
        const registration = this.registrations.get(sessionId);
        this.registrations.delete(sessionId);
        if (registration === undefined)
            return;
        this.disposeRegistration(registration);
    }
    /** Remove every Agent-owned section; later assemblies retire the sources normally. */
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        for (const registration of this.registrations.values())
            this.disposeRegistration(registration);
        this.registrations.clear();
        this.agents.clear();
        this.pending.clear();
    }
}
//# sourceMappingURL=prompt-injection.js.map