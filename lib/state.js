/**
 * Per-plugin summary cache: one JSON document keyed by session and page-content
 * hash, with serialized atomic writes. It never writes into Session logs.
 * @module @trisetide/session-memory/state
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isSummary(value) {
    return isRecord(value) && typeof value['key'] === 'string' && typeof value['summary'] === 'string';
}
function emptyDocument() {
    return { version: 1, sessions: {} };
}
function normalizeDocument(value) {
    if (!isRecord(value) || value['version'] !== 1 || !isRecord(value['sessions']))
        return emptyDocument();
    const sessions = {};
    for (const [sessionId, session] of Object.entries(value['sessions'])) {
        if (!isRecord(session) || !isRecord(session['summares']))
            continue;
        const summares = {};
        for (const [key, summary] of Object.entries(session['summares'])) {
            if (isSummary(summary))
                summares[key] = summary;
        }
        sessions[sessionId] = { summares };
    }
    return { version: 1, sessions };
}
/** Serially persisted summary cache under the plugin state directory. */
export class SummaryStore {
    stateDir;
    /** Resolves after the first load. */
    ready;
    data = emptyDocument();
    loaded = false;
    queue = Promise.resolve();
    constructor(stateDir) {
        this.stateDir = stateDir;
        this.ready = this.load();
    }
    get file() {
        return join(this.stateDir, 'summaries.json');
    }
    async load() {
        try {
            await mkdir(this.stateDir, { recursive: true, mode: 0o700 });
        }
        catch { /* the directory may already exist */ }
        try {
            const raw = await readFile(this.file, 'utf8');
            this.data = normalizeDocument(JSON.parse(raw));
        }
        catch { /* a missing or unreadable cache starts empty */ }
        this.loaded = true;
    }
    /** Read one cached summary by exact session and page-content hash. */
    get(sessionId, key) {
        return this.data.sessions[sessionId]?.summares[key];
    }
    /**
     * Store one summary and persist the whole cache atomically.
     * @param sessionId - owning session id.
     * @param summary - validated summary record.
     * @returns when the write has completed.
     */
    async put(sessionId, summary) {
        await this.ready;
        const task = this.queue.then(async () => {
            if (!this.loaded)
                await this.ready;
            const previous = this.data;
            const sessions = { ...previous.sessions };
            const existing = sessions[sessionId]?.summares ?? {};
            sessions[sessionId] = { summares: { ...existing, [summary.key]: summary } };
            const next = { version: 1, sessions };
            await this.writeAtomic(next);
            this.data = next;
        });
        this.queue = task.then(() => undefined, () => undefined);
        await task;
    }
    async writeAtomic(value) {
        const temporary = this.file + '.' + String(process.pid) + '.' + String(Date.now()) + '.tmp';
        await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
        await rename(temporary, this.file);
    }
}
//# sourceMappingURL=state.js.map