import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { rankPopoverItems, scorePopoverItem, type PopoverRankItem } from './popover-rank'
import {
  SIDE_QUESTION_PERMISSION_RULES,
  SIDE_QUESTION_DISABLED_TOOLS,
  PROMOTED_SIDE_QUESTION_SEED_PREFIX,
  extractSideQuestionAnchor,
  resolveForkCutoffMessageId,
  buildSideQuestionPrompt,
  buildPromotedSideQuestionSeed,
  buildPromotedSessionTitle,
  promoteSideQuestionFlow,
  isPromotedSideQuestionSeed,
} from '../../utils/side-question-helpers'
import type { Message, Session } from '../../types/opencode'

describe('Side Question (/btw) logic and popover ranking tests', () => {
  it('ranks /btw higher than BugInvestigation when typing "b"', () => {
    const btwItem: PopoverRankItem = {
      type: 'command',
      item: {
        name: 'btw',
        description: 'Ask a quick question without interrupting the main conversation.',
      },
    }
    const bugItem: PopoverRankItem = {
      type: 'skill',
      item: {
        name: 'BugInvestigation',
        description: 'When a runtime bug, failed test, crash, or unexpected behavior occurs...',
      },
    }

    const btwScore = scorePopoverItem('btw', btwItem.item.description, 'b')
    const bugScore = scorePopoverItem('BugInvestigation', bugItem.item.description, 'b')

    // Since 'btw' is shorter than 'BugInvestigation', it has a strictly lower score and ranks first
    assert.ok(btwScore < bugScore, `Expected btwScore (${btwScore}) < bugScore (${bugScore})`)

    const ranked = rankPopoverItems([bugItem, btwItem], 'b')
    assert.equal(ranked[0].item.name, 'btw')
  })

  it('ranks /btw at the very top when typing "btw"', () => {
    const items: PopoverRankItem[] = [
      {
        type: 'skill',
        item: { name: 'BugInvestigation', description: 'When a bug occurs' },
      },
      {
        type: 'command',
        item: {
          name: 'btw',
          description: 'Ask a quick question without interrupting the main conversation.',
        },
      },
    ]

    const ranked = rankPopoverItems(items, 'btw')
    assert.equal(ranked.length, 1)
    assert.equal(ranked[0].item.name, 'btw')
  })

  it('correctly detects and parses /btw command prefix', () => {
    const parseBtw = (text: string): { isBtw: boolean; question: string } => {
      const trimmed = text.trim()
      const isBtw = trimmed.startsWith('/btw ') || trimmed === '/btw'
      const question = isBtw ? trimmed.replace(/^\/btw\s*/, '').trim() : ''
      return { isBtw, question }
    }

    assert.deepEqual(parseBtw('/btw 你好'), { isBtw: true, question: '你好' })
    assert.deepEqual(parseBtw('/btw    什么是 Nanite？   '), { isBtw: true, question: '什么是 Nanite？' })
    assert.deepEqual(parseBtw('/btw'), { isBtw: true, question: '' })
    assert.deepEqual(parseBtw('btw hello'), { isBtw: false, question: '' })
    assert.deepEqual(parseBtw('/summary project'), { isBtw: false, question: '' })
  })

  it('formats side question prompt context correctly with active messages', () => {
    const formatPrompt = (question: string, recentUserQuestion?: string) => {
      let contextBlock = ''
      if (recentUserQuestion) {
        contextBlock = `\n\n[Active Conversation Context (Read-only reference)]:\nUser: ${recentUserQuestion}\n[End of Context]\n`
      }
      return `[Side Question - Answer concisely and directly to help the user without interrupting their main task]${contextBlock}\nQuestion: ${question}`
    }

    const formatted = formatPrompt('如何定义一个函数？', '正在重构 main.ts')
    assert.ok(formatted.includes('Question: 如何定义一个函数？'))
    assert.ok(formatted.includes('正在重构 main.ts'))
    assert.ok(formatted.includes('[Side Question - Answer concisely and directly'))
  })

  it('filters out user message parts to prevent leaking prompt into answer', () => {
    const userMessageIds = new Set(['msg_user_1', 'msg_user_2'])

    const isAssistantPart = (messageID: string) => !userMessageIds.has(messageID)

    assert.equal(isAssistantPart('msg_user_1'), false, 'User message part must be rejected')
    assert.equal(isAssistantPart('msg_user_2'), false, 'User message part must be rejected')
    assert.equal(isAssistantPart('msg_assistant_1'), true, 'Assistant part must be accepted')
  })

  it('handles multi-question pagination and clamping', () => {
    const list = [
      { id: 'q1', question: 'Question 1' },
      { id: 'q2', question: 'Question 2' },
      { id: 'q3', question: 'Question 3' },
    ]

    const nextIndex = (current: number) => Math.min(list.length - 1, current + 1)
    const prevIndex = (current: number) => Math.max(0, current - 1)

    assert.equal(nextIndex(0), 1)
    assert.equal(nextIndex(1), 2)
    assert.equal(nextIndex(2), 2) // Clamped at end

    assert.equal(prevIndex(2), 1)
    assert.equal(prevIndex(1), 0)
    assert.equal(prevIndex(0), 0) // Clamped at start
  })

  it('guarantees per-conversation session isolation when switching conversations', () => {
    // Model the per-session store structure used in useSideQuestion
    const questionsBySession: Record<string, { id: string; question: string }[]> = {
      session_opus: [
        { id: 'q1', question: 'Side question 1 for Opus' },
        { id: 'q2', question: 'Side question 2 for Opus' },
      ],
      session_grok: [{ id: 'q3', question: 'Side question for Grok' }],
    }

    const getSessionState = (sessionId: string | null) => {
      const key = sessionId || '__draft__'
      const questions = questionsBySession[key] || []
      return {
        totalCount: questions.length,
        currentSideQuestion: questions.length > 0 ? questions[0] : null,
        isCardOpen: questions.length > 0,
      }
    }

    // 1. In session_opus: sees 2 side questions
    const opusState = getSessionState('session_opus')
    assert.equal(opusState.totalCount, 2)
    assert.equal(opusState.currentSideQuestion?.question, 'Side question 1 for Opus')
    assert.equal(opusState.isCardOpen, true)

    // 2. Switching to a new empty draft session (null): side questions MUST be completely absent
    const draftState = getSessionState(null)
    assert.equal(draftState.totalCount, 0, 'New session must have 0 side questions')
    assert.equal(draftState.currentSideQuestion, null, 'New session must have no current side question')
    assert.equal(draftState.isCardOpen, false, 'Card must be closed in new session')

    // 3. Switching to another existing session (session_grok): sees only Grok side question
    const grokState = getSessionState('session_grok')
    assert.equal(grokState.totalCount, 1)
    assert.equal(grokState.currentSideQuestion?.question, 'Side question for Grok')
    assert.equal(grokState.isCardOpen, true)

    // 4. Switching to an arbitrary conversation with no side questions
    const emptyState = getSessionState('session_other')
    assert.equal(emptyState.totalCount, 0)
    assert.equal(emptyState.currentSideQuestion, null)
    assert.equal(emptyState.isCardOpen, false)
  })

  it('cleans up side questions when parent session is deleted', () => {
    const questionsBySession: Record<string, { id: string }[]> = {
      session_to_delete: [{ id: 'q1' }],
      session_keep: [{ id: 'q2' }],
    }

    const clearSession = (id: string) => {
      delete questionsBySession[id]
    }

    clearSession('session_to_delete')
    assert.equal(questionsBySession['session_to_delete'], undefined)
    assert.ok(questionsBySession['session_keep'] !== undefined)
  })

  it('persists side questions and sanitizes generating state upon reload', () => {
    const rawStorage = JSON.stringify({
      questionsBySession: {
        session_1: [
          { id: 'q1', question: 'Done question', status: 'done', answer: 'Ans 1' },
          { id: 'q2', question: 'Interrupted question', status: 'generating', answer: 'Partial' },
        ],
      },
      currentIndexBySession: { session_1: 1 },
      cardOpenBySession: { session_1: true },
      selectedModel: { providerID: 'obsidian', modelID: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' },
    })

    const parsed = JSON.parse(rawStorage)
    const sanitizedQuestions: Record<string, any[]> = {}
    for (const [sId, list] of Object.entries(parsed.questionsBySession as Record<string, any[]>)) {
      sanitizedQuestions[sId] = list.map((item) => {
        if (item.status === 'generating') {
          return { ...item, status: 'done' }
        }
        return item
      })
    }

    assert.equal(sanitizedQuestions['session_1'].length, 2)
    assert.equal(sanitizedQuestions['session_1'][0].status, 'done')
    assert.equal(sanitizedQuestions['session_1'][1].status, 'done', 'Interrupted generating question must become done on reload')
    assert.equal(parsed.currentIndexBySession['session_1'], 1)
    assert.equal(parsed.cardOpenBySession['session_1'], true)
    assert.deepEqual(parsed.selectedModel, {
      providerID: 'obsidian',
      modelID: 'gpt-6.1-sol',
      name: 'GPT-6.1 Sol',
    })
  })

  it('sanitizes obsolete claude-opus-5-5 from stored data and self-heals to gpt-6.1-sol', () => {
    const rawStorage = JSON.stringify({
      questionsBySession: {},
      selectedModel: { providerID: 'obsidian', modelID: 'claude-opus-5-5', name: 'claude-opus-5-5' },
    })

    const parsed = JSON.parse(rawStorage)
    let selectedModel = parsed.selectedModel
    if (selectedModel && typeof selectedModel === 'object') {
      const mId = (selectedModel.modelID || '').toLowerCase()
      if (mId === 'claude-opus-5-5' || mId.includes('5-5') || mId.includes('opus-5.5')) {
        selectedModel = undefined
      }
    }

    assert.equal(selectedModel, undefined, 'Obsolete claude-opus-5-5 must be dropped upon load')

    // Initial state fallback
    const resolvedModel = selectedModel || { providerID: 'obsidian', modelID: 'gpt-6.1-sol', name: 'gpt-6.1-sol' }
    assert.equal(resolvedModel.modelID, 'gpt-6.1-sol')
  })

  it('allows searching and matching gpt-6.1-sol with "6." or "6.1"', () => {
    const models = [
      { id: 'gpt-6.1-sol', name: 'gpt-6.1-sol' },
      { id: 'grok-4.6', name: 'grok-4.6' },
      { id: 'big-pickle', name: 'Big Pickle' },
    ]

    const query1 = '6.'
    const matched1 = models.filter((m) => m.id.toLowerCase().includes(query1) || m.name.toLowerCase().includes(query1))
    assert.equal(matched1.length, 1)
    assert.equal(matched1[0].id, 'gpt-6.1-sol')

    const query2 = '6.1'
    const matched2 = models.filter((m) => m.id.toLowerCase().includes(query2) || m.name.toLowerCase().includes(query2))
    assert.equal(matched2.length, 1)
    assert.equal(matched2[0].id, 'gpt-6.1-sol')
  })

  it('intelligently calculates dropdown placement based on viewport space', () => {
    // calculateDropdownPlacement contract:
    // If space below is >= 260px or > space above, pop downwards ('bottom')
    // Otherwise pop upwards ('top')
    const calculatePlacement = (rect: { top: number; bottom: number }, windowHeight: number): 'top' | 'bottom' => {
      const spaceBelow = windowHeight - rect.bottom
      const spaceAbove = rect.top
      const dropdownEstimatedHeight = 260
      if (spaceBelow >= dropdownEstimatedHeight || spaceBelow > spaceAbove) {
        return 'bottom'
      }
      return 'top'
    }

    // 1. Ample space below (e.g. card at middle/top) -> pops downward
    assert.equal(calculatePlacement({ top: 100, bottom: 130 }, 900), 'bottom')

    // 2. Button near bottom of screen (space below only 50px, space above 700px) -> pops upward
    assert.equal(calculatePlacement({ top: 750, bottom: 780 }, 800), 'top')

    // 3. Exactly enough space below (260px) -> pops downward
    assert.equal(calculatePlacement({ top: 500, bottom: 540 }, 800), 'bottom')
  })

  it('correctly clamps side question card height within min and max boundaries', () => {
    const clampHeight = (raw: number, windowHeight: number): number => {
      const min = 130
      const max = Math.max(min, windowHeight - 120)
      return Math.max(min, Math.min(Math.round(raw), max))
    }

    const windowHeight = 900
    // Below minimum 130px (e.g. 50px) -> clamped to 130px (at least 3 lines of text)
    assert.equal(clampHeight(50, windowHeight), 130)
    assert.equal(clampHeight(129, windowHeight), 130)

    // Above maximum (900 - 120 = 780px) -> clamped to 780px
    assert.equal(clampHeight(850, windowHeight), 780)
    assert.equal(clampHeight(1200, windowHeight), 780)

    // Normal values inside range -> preserved
    assert.equal(clampHeight(360, windowHeight), 360)
    assert.equal(clampHeight(500, windowHeight), 500)
  })

  it('persists card height to localStorage and recovers clamped height', () => {
    const storage: Record<string, string> = {}
    const key = 'opencode_side_question_height'

    const saveHeight = (h: number) => {
      storage[key] = String(h)
    }

    const loadHeight = (windowHeight: number) => {
      const saved = storage[key]
      if (saved) {
        const parsed = parseInt(saved, 10)
        if (!isNaN(parsed)) {
          const min = 130
          const max = Math.max(min, windowHeight - 120)
          return Math.max(min, Math.min(parsed, max))
        }
      }
      return 360
    }

    // Default when empty
    assert.equal(loadHeight(900), 360)

    // Save and load
    saveHeight(480)
    assert.equal(loadHeight(900), 480)

    // Clamps if window shrunk
    saveHeight(800)
    assert.equal(loadHeight(600), 480) // 600 - 120 = 480
  })

  it('formats copy content correctly across all 3 copy modes', () => {
    const item = {
      question: '本质上是什么？修改的时候，使用的技术是？',
      answer: '这套机制的本质是脱离 Git 依赖的前置快照引擎。',
      thought: '正在思考...',
    }

    const formatCopy = (type: 'input' | 'output' | 'all', data: typeof item) => {
      if (type === 'input') return data.question || ''
      if (type === 'output') return data.answer || data.thought || ''
      const answerContent = data.answer || data.thought || ''
      return `Side Question: ${data.question}\n\n${answerContent}`
    }

    // 1. Input only: returns pure user question
    assert.equal(
      formatCopy('input', item),
      '本质上是什么？修改的时候，使用的技术是？'
    )

    // 2. Output only: returns model answer
    assert.equal(
      formatCopy('output', item),
      '这套机制的本质是脱离 Git 依赖的前置快照引擎。'
    )

    // 3. Combined Q&A: formats with "Side Question: <question>\n\n<answer>"
    assert.equal(
      formatCopy('all', item),
      'Side Question: 本质上是什么？修改的时候，使用的技术是？\n\n这套机制的本质是脱离 Git 依赖的前置快照引擎。'
    )

    // 4. Fallback to thought when answer is empty
    const thoughtOnlyItem = {
      question: '正在处理的问题',
      answer: '',
      thought: '思考中...',
    }
    assert.equal(formatCopy('output', thoughtOnlyItem), '思考中...')
    assert.equal(
      formatCopy('all', thoughtOnlyItem),
      'Side Question: 正在处理的问题\n\n思考中...'
    )
  })

  it('enforces non-edit permission rules and disabled mutating tools for unpromoted Side Questions', () => {
    const deniedPermissions = new Map(
      SIDE_QUESTION_PERMISSION_RULES.map((r) => [r.permission, r.action])
    )
    assert.equal(deniedPermissions.get('edit'), 'deny')
    assert.equal(deniedPermissions.get('write'), 'deny')
    assert.equal(deniedPermissions.get('apply_patch'), 'deny')
    assert.equal(deniedPermissions.get('bash'), 'deny')
    assert.equal(deniedPermissions.get('task'), 'deny')
    assert.equal(deniedPermissions.get('todowrite'), 'deny')
    assert.equal(deniedPermissions.get('question'), 'deny')

    assert.equal(SIDE_QUESTION_DISABLED_TOOLS.edit, false)
    assert.equal(SIDE_QUESTION_DISABLED_TOOLS.write, false)
    assert.equal(SIDE_QUESTION_DISABLED_TOOLS.apply_patch, false)
    assert.equal(SIDE_QUESTION_DISABLED_TOOLS.bash, false)
    assert.equal(SIDE_QUESTION_DISABLED_TOOLS.task, false)
    assert.equal(SIDE_QUESTION_DISABLED_TOOLS.todowrite, false)
    assert.equal(SIDE_QUESTION_DISABLED_TOOLS.read, undefined)
  })

  it('extracts clean Started-from anchor message ID, preview, and branch tail from parent messages', () => {
    const makeMsg = (id: string, role: 'user' | 'assistant', text: string): Message => ({
      info: { id, sessionID: 'ses_parent', role, time: { created: 1000 } },
      parts: [{ id: `prt_${id}`, sessionID: 'ses_parent', messageID: id, type: 'text', text }],
    })

    const empty = extractSideQuestionAnchor([])
    assert.deepEqual(empty, {
      anchorMessageId: undefined,
      anchorMessagePreview: undefined,
      branchTailMessageId: undefined,
    })

    const msgs = [
      makeMsg('msg_1', 'user', 'First prompt'),
      makeMsg('msg_2', 'assistant', 'First reply'),
      makeMsg(
        'msg_3',
        'user',
        '[CALLER=HOST task=123] <user_intent>\n记录这个元插件到相应地方了吗？AISpace这。\n并且看看好不好\n</user_intent>'
      ),
      makeMsg('msg_4', 'assistant', 'Second reply'),
    ]

    const anchor = extractSideQuestionAnchor(msgs)
    assert.equal(anchor.anchorMessageId, 'msg_3')
    assert.equal(anchor.branchTailMessageId, 'msg_4')
    assert.equal(anchor.anchorMessagePreview, '记录这个元插件到相应地方了吗？AISpace这。 并且看看好不好')
  })

  it('computes exact daemon fork cutoff messageID (strictly-before semantics) for mid-history vs tail branches', () => {
    const makeMsg = (id: string, role: 'user' | 'assistant'): Message => ({
      info: { id, sessionID: 'ses_parent', role, time: { created: 1000 } },
      parts: [],
    })

    const msgs = [
      makeMsg('msg_1', 'user'),
      makeMsg('msg_2', 'assistant'),
      makeMsg('msg_3', 'user'),
      makeMsg('msg_4', 'assistant'),
      makeMsg('msg_5', 'user'),
      makeMsg('msg_6', 'assistant'),
    ]

    // When branched at the tail (msg_6 is still last), omit messageID to fork full history
    assert.equal(resolveForkCutoffMessageId(msgs, 'msg_6', 'msg_5'), undefined)

    // When parent grew later (branched at msg_4, now msg_5..6 exist), cutoff is msg_5 so msg_1..msg_4 are included
    assert.equal(resolveForkCutoffMessageId(msgs, 'msg_4', 'msg_3'), 'msg_5')

    // Fallback using anchorMessageId when branchTailMessageId is missing: spans msg_3 + msg_4 -> cutoff msg_5
    assert.equal(resolveForkCutoffMessageId(msgs, undefined, 'msg_3'), 'msg_5')
  })

  it('builds read-only side question prompt and clean promoted session title & seed without [Side Question] prefix', () => {
    const msgs: Message[] = [
      {
        info: { id: 'msg_1', sessionID: 'ses_1', role: 'user', time: { created: 1 } },
        parts: [{ id: 'p1', sessionID: 'ses_1', messageID: 'msg_1', type: 'text', text: 'Inspect store.ts' }],
      },
    ]

    const prompt = buildSideQuestionPrompt('Explain the state shape', msgs)
    assert.ok(prompt.includes('Read-only Q&A mode'))
    assert.ok(prompt.includes('Inspect store.ts'))
    assert.ok(prompt.includes('Question: Explain the state shape'))

    const title = buildPromotedSessionTitle('/btw   这是一个非常长的旁路测试问题标题用来验证截断与前缀清理逻辑是否准确  ')
    assert.ok(!title.startsWith('[Side Question]'))
    assert.ok(title.length <= 48)

    const seed = buildPromotedSideQuestionSeed({
      question: '这是一个测试',
      answer: '已确认原因，下一步可以修改文件。',
    })
    assert.ok(seed.startsWith(PROMOTED_SIDE_QUESTION_SEED_PREFIX))
    assert.ok(seed.includes('这是一个测试'))
    assert.ok(seed.includes('已确认原因，下一步可以修改文件。'))
    assert.ok(!seed.includes('**'), 'Seed text must avoid raw markdown bold markers in plain-text user bubble')
  })

  it('handles anchor edge cases (attachment fallback, >96-char truncation, thought-only seed, /btw title)', () => {
    const attachOnlyMsg: Message = {
      info: { id: 'msg_img', sessionID: 'ses_1', role: 'user', time: { created: 1 } },
      parts: [{ id: 'p_img', sessionID: 'ses_1', messageID: 'msg_img', type: 'file', mime: 'image/png', url: 'data:image/png;base64,abc' }],
    }
    const attachAnchor = extractSideQuestionAnchor([attachOnlyMsg])
    assert.equal(attachAnchor.anchorMessageId, 'msg_img')
    assert.equal(attachAnchor.anchorMessagePreview, '[Attachment]')

    const longText = 'A'.repeat(120)
    const longMsg: Message = {
      info: { id: 'msg_long', sessionID: 'ses_1', role: 'user', time: { created: 1 } },
      parts: [{ id: 'p_long', sessionID: 'ses_1', messageID: 'msg_long', type: 'text', text: longText }],
    }
    const longAnchor = extractSideQuestionAnchor([longMsg])
    assert.equal(longAnchor.anchorMessagePreview?.length, 96)
    assert.ok(longAnchor.anchorMessagePreview?.endsWith('…'))

    const thoughtSeed = buildPromotedSideQuestionSeed({ question: 'Why?', thought: 'Because X', answer: '' })
    assert.ok(thoughtSeed.includes('Because X'))
    assert.equal(buildPromotedSessionTitle('/btw   check   port  '), 'check port')
    assert.equal(buildPromotedSessionTitle('[Side Question]   '), 'Promoted Side Question')
  })

  it('recognizes promoted seed messages so maybeSendGoOn auto-retry ignores them', () => {
    const seededMsg: Message = {
      info: { id: 'msg_seed', sessionID: 'ses_promoted', role: 'user', time: { created: 1 } },
      parts: [
        {
          id: 'prt_seed',
          sessionID: 'ses_promoted',
          messageID: 'msg_seed',
          type: 'text',
          text: buildPromotedSideQuestionSeed({ question: 'Q', answer: 'A' }),
        },
      ],
    }
    const normalMsg: Message = {
      info: { id: 'msg_user', sessionID: 'ses_promoted', role: 'user', time: { created: 2 } },
      parts: [{ id: 'prt_u', sessionID: 'ses_promoted', messageID: 'msg_user', type: 'text', text: 'Fix bug' }],
    }
    assert.equal(isPromotedSideQuestionSeed(seededMsg), true)
    assert.equal(isPromotedSideQuestionSeed(normalMsg), false)
    assert.equal(isPromotedSideQuestionSeed(null), false)
  })

  it('promoteSideQuestionFlow forks parent, switches agent+model, seeds noReply, and propagates getMessages errors', async () => {
    const baseSession = (id: string): Session => ({
      id,
      slug: id,
      projectID: 'proj_1',
      directory: '/home/developer/projects/APISpace',
      title: 'T',
      agent: 'build',
      model: { id: 'gpt-6.1-sol', providerID: 'obsidian' },
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      cost: 0,
      time: { created: 1, updated: 1 },
    })

    // 1. Happy path: forks parent at cutoff, switches agent to build and model via switchSessionModel, seeds message
    const calls: string[] = []
    const promoted = await promoteSideQuestionFlow(
      {
        id: 'side_1',
        sessionID: 'ses_shadow',
        parentSessionId: 'ses_parent',
        anchorMessageId: 'msg_1',
        branchTailMessageId: 'msg_2',
        question: '/btw Check retry loop',
        answer: 'Retry loop stops at 5.',
        thought: '',
      },
      {
        directory: '/home/developer/projects/APISpace',
        model: { providerID: 'obsidian', modelID: 'gpt-6.1-sol' },
      },
      {
        getMessages: async (sid) => {
          calls.push(`getMessages:${sid}`)
          if (sid === 'ses_parent') {
            return [
              { info: { id: 'msg_1', sessionID: sid, role: 'user', time: { created: 1 } }, parts: [] },
              { info: { id: 'msg_2', sessionID: sid, role: 'assistant', time: { created: 2 } }, parts: [] },
              { info: { id: 'msg_3', sessionID: sid, role: 'user', time: { created: 3 } }, parts: [] },
            ]
          }
          return []
        },
        forkSession: async (sid, opts) => {
          calls.push(`forkSession:${sid}:${opts?.messageID}`)
          return baseSession('ses_forked')
        },
        createSession: async () => {
          calls.push('createSession')
          return baseSession('ses_created')
        },
        updateSession: async (sid, updates) => {
          calls.push(`updateSession:${sid}:${updates.title}`)
          return { ...baseSession(sid), title: updates.title || 'T' }
        },
        switchSessionAgent: async (sid, agent) => {
          calls.push(`switchSessionAgent:${sid}:${agent}`)
        },
        switchSessionModel: async (sid, model) => {
          calls.push(`switchSessionModel:${sid}:${model.providerID}/${model.id}`)
        },
        seedPromotedMessage: async (sid, text) => {
          calls.push(`seedPromotedMessage:${sid}:${text.startsWith(PROMOTED_SIDE_QUESTION_SEED_PREFIX)}`)
        },
      }
    )

    assert.equal(promoted.id, 'ses_forked')
    assert.deepEqual(calls, [
      'getMessages:ses_parent',
      'forkSession:ses_parent:msg_3',
      'updateSession:ses_forked:Check retry loop',
      'switchSessionAgent:ses_forked:build',
      'switchSessionModel:ses_forked:obsidian/gpt-6.1-sol',
      'seedPromotedMessage:ses_forked:true',
      'getMessages:ses_forked',
    ])

    // 2. Empty parent ([]) falls back cleanly to createSession
    const emptyCalls: string[] = []
    const fallbackSession = await promoteSideQuestionFlow(
      {
        id: 'side_2',
        sessionID: 'ses_shadow2',
        parentSessionId: 'ses_empty_parent',
        question: 'Fresh question',
        answer: 'Fresh answer',
      },
      { directory: '/home/developer/projects/APISpace' },
      {
        getMessages: async () => [],
        forkSession: async () => {
          emptyCalls.push('forkSession')
          return baseSession('ses_never')
        },
        createSession: async () => {
          emptyCalls.push('createSession')
          return baseSession('ses_created_empty')
        },
        updateSession: async (sid, updates) => ({ ...baseSession(sid), title: updates.title || 'T' }),
        switchSessionAgent: async () => {},
        switchSessionModel: async () => {},
        seedPromotedMessage: async () => {},
      }
    )
    assert.equal(fallbackSession.id, 'ses_created_empty')
    assert.deepEqual(emptyCalls, ['createSession'])

    // 3. Transient getMessages error MUST propagate instead of silently falling back to an empty session
    let createdOnError = false
    await assert.rejects(
      () =>
        promoteSideQuestionFlow(
          {
            id: 'side_3',
            sessionID: 'ses_shadow3',
            parentSessionId: 'ses_parent_err',
            question: 'Should fail safely',
            answer: 'Ans',
          },
          { directory: '/home/developer/projects/APISpace' },
          {
            getMessages: async () => {
              throw new Error('HTTP 502: Upstream timeout')
            },
            forkSession: async () => baseSession('ses_never'),
            createSession: async () => {
              createdOnError = true
              return baseSession('ses_never')
            },
            updateSession: async (sid) => baseSession(sid),
            switchSessionAgent: async () => {},
            switchSessionModel: async () => {},
            seedPromotedMessage: async () => {},
          }
        ),
      /Upstream timeout/
    )
    assert.equal(createdOnError, false, 'Must NOT create an empty session when getMessages fails')
  })
})

