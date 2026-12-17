import type { Message, PromptAttachment } from '../types/opencode'
import { extractUserMessageDraft } from './prompt-attachments'

export function extractDraftFromMessage(message: Message): { text: string; attachments: PromptAttachment[] } {
  const { text, attachments } = extractUserMessageDraft(message, {
    textJoiner: '\n',
    attachmentOrder: 'files-first',
  })
  return { text, attachments }
}
