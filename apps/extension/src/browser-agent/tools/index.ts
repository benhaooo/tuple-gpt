import type { ToolBinding, ToolProvider } from '@tuple-gpt/ai-core'
import { BrowserToolNames, type BrowserToolName } from '../core'
import { BrowserAgentProviderId } from './shared'
import { controlVideoTool } from './control-video'
import { describeTabTool } from './describe-tab'
import { findInPageTool } from './find-in-page'
import { interactTool } from './interact'
import { listTabsTool } from './list-tabs'
import { manageTabTool } from './manage-tab'
import { readPageTool } from './read-page'
import { screenshotTool } from './screenshot'
import { snapshotPageTool } from './snapshot-page'
import { waitTool } from './wait'

/**
 * 工具目录。每个文件夹自带入参 schema、说明和执行体，这里只负责登记。
 *
 * `Record<BrowserToolName, …>` 是完备性检查：漏登记一个就编译不过。
 */
const browserTools: Record<BrowserToolName, ToolBinding> = {
  browser_list_tabs: listTabsTool,
  browser_describe_tab: describeTabTool,
  browser_manage_tab: manageTabTool,
  browser_read_page: readPageTool,
  browser_find_in_page: findInPageTool,
  browser_snapshot_page: snapshotPageTool,
  browser_screenshot: screenshotTool,
  browser_interact: interactTool,
  browser_wait: waitTool,
  browser_control_video: controlVideoTool,
}

/**
 * 工具对外的唯一入口。binding 无状态，`BrowserToolNames` 只是给出稳定顺序。
 */
export const browserAgentToolProvider: ToolProvider = {
  id: BrowserAgentProviderId,
  getTools: () => BrowserToolNames.map(name => browserTools[name]),
}
