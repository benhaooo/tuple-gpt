import type { ToolBinding } from '@tuple-gpt/ai-core'
import { askUserTool } from './ask-user'
import { currentTimeTool } from './current-time'

export const builtinTools: ToolBinding[] = [currentTimeTool, askUserTool]

export { askUserTool, currentTimeTool }
