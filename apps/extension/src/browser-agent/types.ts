/**
 * `PageRef` 归 NavigationRegistry，`ArtifactRecord` 归 ArtifactStore——两个都是被实现
 * 或用作类型标注的形状，所以留在这里而不是贴在实现旁边。
 *
 * 工具访问 background 的类型不在这里：那条路的契约就是 `background/api.ts` 里
 * `BackgroundApi` 的签名本身，`client.ts` 的 `Remote<T>` 直接从它推导。
 */
export type PageRef = {
  tabId: number
  revision: number
  sessionId: string
  url: string
}

export interface ArtifactRecord {
  id: string
  type: 'dom_snapshot' | 'accessibility_tree' | 'screenshot' | 'text'
  mimeType: string
  data: string
  createdAt: number
  expiresAt: number
  size: number
  metadata?: Record<string, unknown>
}
