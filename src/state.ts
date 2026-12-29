/**
 * Per-plugin summary cache: one JSON document keyed by session and page-content
 * hash, with serialized atomic writes. It never writes into Session logs.
 * @module @trisetide/session-memory/state
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** One cached page summary bound to an exact page-content hash. */
export interface StoredSummary {
  /** SHA-256 content hash of the summarized page. */
  readonly key: string
  /** Chinese summary text (or a marked deterministic preview fallback). */
  readonly summary: string
  /** True when the summary is the deterministic fallback preview. */
  readonly fallback?: boolean
  /** Exact model that wrote the summary when known. */
  readonly model?: string
  /** Summary write time in Unix epoch milliseconds. */
  readonly updatedAt: number
}

interface StoredSession {
  readonly summares: Record<string, StoredSummary>
}

interface StoredDocument {
  readonly version: 1
  readonly sessions: Record<string, StoredSession>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSummary(value: unknown): value is StoredSummary {
  return isRecord(value) && typeof value['key'] === 'string' && typeof value['summary'] === 'string'
}

function emptyDocument(): StoredDocument {
  return { version: 1, sessions: {} }
}

function normalizeDocument(value: unknown): StoredDocument {
  if (!isRecord(value) || value['version'] !== 1 || !isRecord(value['sessions'])) return emptyDocument()
  const sessions: Record<string, StoredSession> = {}
  for (const [sessionId, session] of Object.entries(value['sessions'])) {
    if (!isRecord(session) || !isRecord(session['summares'])) continue
    const summares: Record<string, StoredSummary> = {}
    for (const [key, summary] of Object.entries(session['summares'])) {
      if (isSummary(summary)) summares[key] = summary
    }
    sessions[sessionId] = { summares }
  }
  return { version: 1, sessions }
}

/** Serially persisted summary cache under the plugin state directory. */
export class SummaryStore {
  /** Resolves after the first load. */
  readonly ready: Promise<void>
  private data: StoredDocument = emptyDocument()
  private loaded = false
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly stateDir: string) {
    this.ready = this.load()
  }

  private get file(): string {
    return join(this.stateDir, 'summaries.json')
  }

  private async load(): Promise<void> {
    try {
      await mkdir(this.stateDir, { recursive: true, mode: 0o700 })
    } catch { /* the directory may already exist */ }
    try {
      const raw = await readFile(this.file, 'utf8')
      this.data = normalizeDocument(JSON.parse(raw) as unknown)
    } catch { /* a missing or unreadable cache starts empty */ }
    this.loaded = true
  }

  /** Read one cached summary by exact session and page-content hash. */
  get(sessionId: string, key: string): StoredSummary | undefined {
    return this.data.sessions[sessionId]?.summares[key]
  }

  /**
   * Store one summary and persist the whole cache atomically.
   * @param sessionId - owning session id.
   * @param summary - validated summary record.
   * @returns when the write has completed.
   */
  async put(sessionId: string, summary: StoredSummary): Promise<void> {
    await this.ready
    const task = this.queue.then(async () => {
      if (!this.loaded) await this.ready
      const previous = this.data
      const sessions: Record<string, StoredSession> = { ...previous.sessions }
      const existing = sessions[sessionId]?.summares ?? {}
      sessions[sessionId] = { summares: { ...existing, [summary.key]: summary } }
      const next: StoredDocument = { version: 1, sessions }
      await this.writeAtomic(next)
      this.data = next
    })
    this.queue = task.then(() => undefined, () => undefined)
    await task
  }

  private async writeAtomic(value: StoredDocument): Promise<void> {
    const temporary = this.file + '.' + String(process.pid) + '.' + String(Date.now()) + '.tmp'
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, this.file)
  }
}
