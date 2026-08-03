import type { ArtifactRef } from '@tuple-gpt/browser-core'
import type { ArtifactRecord } from '../types'

const DATABASE_NAME = 'tuple-gpt-browser-artifacts'
const STORE_NAME = 'artifacts'
const DATABASE_VERSION = 1

/**
 * Artifact 的 payload 统一以字符串存储：二进制内容（截图、PDF 等）以 Base64
 * 编码存入，文本内容保持 UTF-8 明文。编码方式由 mimeType 决定，而非 artifact
 * 的 type 字段——新增二进制类型时无需修改此处。
 */
export function artifactEncoding(mimeType: string): 'base64' | 'utf8' {
  const type = mimeType.toLowerCase()
  return type.startsWith('text/') ||
    type === 'application/json' ||
    type === 'application/xml' ||
    type === 'image/svg+xml' ||
    type.endsWith('+json') ||
    type.endsWith('+xml')
    ? 'utf8'
    : 'base64'
}

/**
 * 将大体积的能力产物（DOM 快照、无障碍树、截图等）以带外方式持久化，
 * 让 RPC 响应只携带轻量的 {@link ArtifactRef} 引用而非原始数据。
 * 记录存储在 IndexedDB 中，受 TTL 和总字节上限双重约束；
 * 若 IndexedDB 不可用，则降级为内存 Map，数据仅在当前 Service Worker 生命周期内有效。
 */
export class ArtifactStore {
  private readonly memoryFallback = new Map<string, ArtifactRecord>()
  private databasePromise?: Promise<IDBDatabase | null>

  constructor(
    private readonly ttlMs = 7 * 24 * 60 * 60_000,
    private readonly maxBytes = 100 * 1024 * 1024,
  ) {}

  /** 写入 payload，自动填充 id / 创建时间 / 过期时间 / 字节大小，并触发过期清理和超限淘汰。 */
  async put(
    input: Omit<ArtifactRecord, 'id' | 'createdAt' | 'expiresAt' | 'size'>,
  ): Promise<ArtifactRecord> {
    const now = Date.now()
    const record: ArtifactRecord = {
      ...input,
      id: crypto.randomUUID(),
      createdAt: now,
      expiresAt: now + this.ttlMs,
      size: this.payloadSize(input.data, input.mimeType),
    }
    const database = await this.database()
    if (!database) {
      this.cleanupMemory()
      this.memoryFallback.set(record.id, record)
      this.trimMemory()
      return record
    }

    await this.cleanup(database)
    await this.request(
      database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(record),
    )
    await this.trimDatabase(database)
    return record
  }

  /** 按 id 读取记录；若已过期则视为不存在并顺手删除。 */
  async get(id: string): Promise<ArtifactRecord | undefined> {
    const database = await this.database()
    if (!database) {
      const record = this.memoryFallback.get(id)
      if (record && record.expiresAt <= Date.now()) this.memoryFallback.delete(id)
      return record?.expiresAt && record.expiresAt > Date.now() ? record : undefined
    }
    const record = await this.request<ArtifactRecord | undefined>(
      database.transaction(STORE_NAME).objectStore(STORE_NAME).get(id),
    )
    if (record && record.expiresAt <= Date.now()) {
      await this.delete(id)
      return undefined
    }
    return record
  }

  /** 从数据库和内存 fallback 中同时删除指定记录。 */
  async delete(id: string): Promise<void> {
    this.memoryFallback.delete(id)
    const database = await this.database()
    if (database) {
      await this.request(
        database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).delete(id),
      )
    }
  }

  /** 将记录转为返回给调用方的轻量引用，只含描述性元数据，不含 payload。 */
  toRef(record: ArtifactRecord): ArtifactRef {
    return {
      artifactId: record.id,
      kind: record.type,
      mimeType: record.mimeType,
      byteLength: record.size,
      createdAt: new Date(record.createdAt).toISOString(),
      expiresAt: new Date(record.expiresAt).toISOString(),
    }
  }

  /**
   * 计算 payload 的实际字节数。Base64 字符串用解码公式推算——每 4 个字符对应
   * 3 字节，再减去末尾 `=` 填充——直接取字符串长度会高估约 33%。
   */
  private payloadSize(data: string, mimeType: string): number {
    if (artifactEncoding(mimeType) === 'utf8') return new Blob([data]).size
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
    return Math.max(0, Math.floor((data.length * 3) / 4) - padding)
  }

  /** 首次调用时打开数据库并缓存 Promise；返回 null 时调用方降级到内存。 */
  private database(): Promise<IDBDatabase | null> {
    if (this.databasePromise) return this.databasePromise
    this.databasePromise = new Promise(resolve => {
      if (!globalThis.indexedDB) return resolve(null)
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' })
          store.createIndex('expiresAt', 'expiresAt')
          store.createIndex('createdAt', 'createdAt')
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    })
    return this.databasePromise
  }

  /** 删除所有已过期的记录。 */
  private async cleanup(database: IDBDatabase): Promise<void> {
    const records = await this.all(database)
    const expired = records.filter(record => record.expiresAt <= Date.now())
    if (expired.length === 0) return
    const store = database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME)
    await Promise.all(expired.map(record => this.request(store.delete(record.id))))
  }

  /** 按创建时间从旧到新淘汰，直到总字节数降到上限以内。 */
  private async trimDatabase(database: IDBDatabase): Promise<void> {
    const records = (await this.all(database)).sort(
      (left, right) => left.createdAt - right.createdAt,
    )
    let total = records.reduce((sum, record) => sum + record.size, 0)
    if (total <= this.maxBytes) return
    const ids: string[] = []
    for (const record of records) {
      if (total <= this.maxBytes) break
      ids.push(record.id)
      total -= record.size
    }
    const store = database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME)
    await Promise.all(ids.map(id => this.request(store.delete(id))))
  }

  /** 读取所有记录，供淘汰逻辑统计总大小时使用。 */
  private all(database: IDBDatabase): Promise<ArtifactRecord[]> {
    return this.request(database.transaction(STORE_NAME).objectStore(STORE_NAME).getAll())
  }

  /** 内存 fallback 的字节上限淘汰，按 Map 插入顺序（即写入顺序）从旧到新删除。 */
  private trimMemory(): void {
    let total = [...this.memoryFallback.values()].reduce((sum, record) => sum + record.size, 0)
    for (const record of this.memoryFallback.values()) {
      if (total <= this.maxBytes) break
      this.memoryFallback.delete(record.id)
      total -= record.size
    }
  }

  /** 内存 fallback 的 TTL 过期清理。 */
  private cleanupMemory(): void {
    const now = Date.now()
    for (const [id, record] of this.memoryFallback) {
      if (record.expiresAt <= now) this.memoryFallback.delete(id)
    }
  }

  /** 将 IDBRequest 的 success/error 回调适配为 Promise。 */
  private request<T = undefined>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
}
