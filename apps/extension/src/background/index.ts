import { registerRpcHandlers } from '../utils/messages'
import { registerBrowserAgentService } from '../browser-agent/background/service'

console.log('Tuple-GPT background script loaded')

registerBrowserAgentService()

registerRpcHandlers({
  openOptionsPage() {
    chrome.runtime.openOptionsPage()
  },
})

chrome.action.onClicked.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
})
