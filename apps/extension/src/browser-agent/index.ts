/**
 * browser-agent 的对外面：只有 sidepanel 侧的工具入口。
 *
 * background 侧（`registerBrowserAgentService`、`ArtifactStore`、
 * `DebuggerSessionManager`）不从这里出去——service worker 用深路径 import，
 * 免得 sidepanel 打包时把 `chrome.debugger` 和 IndexedDB 那部分一起拖进来。
 */
export { browserAgentToolProvider } from './tools'
