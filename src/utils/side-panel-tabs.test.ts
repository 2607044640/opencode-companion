import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Session } from '../types/opencode'
import {
  beginInFlightSideQuestionFork,
  buildAntigravitySideQuestionSystemPrompt,
  buildSideQuestionSessionTitle,
  buildSideQuestionTabTitle,
  endInFlightSideQuestionFork,
  formatSideQuestionInjectToMainContext,
  formatSideQuestionSendToMainDraft,
  getKnownSideQuestionSessionIds,
  isUnpromotedSideQuestionSession,
  isWithinInFlightSideQuestionFork,
  markKnownSideQuestionSession,
  promoteSideQuestionInPlaceFlow,
  unmarkKnownSideQuestionSession,
} from './side-question-helpers'
import {
  buildRightPanelNavItems,
  clampSidePanelWidth,
  closeOtherTabsInSidePanel,
  closeTabInSidePanel,
  closeTabsToRightInSidePanel,
  countSideQuestionsForMain,
  createDefaultSidePanelState,
  CURRENT_GLOBAL_TABS_VERSION,
  GLOBAL_RIGHT_PANEL_BUCKET,
  loadSidePanelState,
  MAX_SIDE_PANEL_WIDTH,
  mergeDaemonThreads,
  MIN_SIDE_PANEL_WIDTH,
  openSwarmInSidePanel,
  openTabInSidePanel,
  renameThreadRecord,
  reopenClosedTabInSidePanel,
  reorderSidePanelTabs,
  resolveParentBucketKey,
  resolveSidePanelCtrlWAction,
  scrubSessionFromSidePanel,
  selectOverviewThreads,
  SIDE_PANEL_STATE_STORAGE_KEY,
  SWARM_PINNED_TAB_ID,
  upsertThreadRecord,
  type SideQuestionThreadRecord,
} from './side-panel-tabs'
import { getNextTabId, getPrevTabId, getTabIdByIndex } from './tab-navigation'

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: overrides.id || 'ses_1',
    slug: overrides.slug || 'ses_1',
    projectID: overrides.projectID || 'proj_1',
    directory: overrides.directory || '/home/developer/projects/APISpace',
    title: overrides.title || 'Main Conversation',
    agent: overrides.agent || 'build',
    model: overrides.model || { id: 'gpt-6.1-sol', providerID: 'obsidian' },
    tokens: overrides.tokens || { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: overrides.cost ?? 0,
    time: overrides.time || { created: 1000, updated: 2000 },
    ...overrides,
  }
}

describe('Antigravity Right Side Panel helpers & Side Question tabs', () => {
  it('filters unpromoted Side Questions via metadata, title prefix, and known registry, while showing promoted ones', () => {
    const metaSide = makeSession({
      id: 'ses_meta_sq',
      title: 'Configure Rider In Godot',
      metadata: { sideQuestion: true, parentSessionId: 'ses_main' },
    })
    assert.equal(isUnpromotedSideQuestionSession(metaSide), true)

    const prefixSide = makeSession({
      id: 'ses_prefix_sq',
      title: '[Side Question] Check store behavior',
    })
    assert.equal(isUnpromotedSideQuestionSession(prefixSide), true)

    const normalMain = makeSession({
      id: 'ses_normal',
      title: 'Implement login flow',
    })
    assert.equal(isUnpromotedSideQuestionSession(normalMain), false)

    // In-memory / persisted registry guards against race before daemon PATCH completes
    markKnownSideQuestionSession('ses_race_sq')
    assert.equal(getKnownSideQuestionSessionIds().has('ses_race_sq'), true)
    assert.equal(
      isUnpromotedSideQuestionSession(makeSession({ id: 'ses_race_sq', title: 'Cloned Main Title' })),
      true
    )

    // Explicit sideQuestion: false means promoted -> allowed into left lists immediately
    assert.equal(
      isUnpromotedSideQuestionSession(
        makeSession({
          id: 'ses_race_sq',
          title: 'Cloned Main Title',
          metadata: { sideQuestion: false, promotedAt: 12345 },
        })
      ),
      false
    )
    unmarkKnownSideQuestionSession('ses_race_sq')
    assert.equal(getKnownSideQuestionSessionIds().has('ses_race_sq'), false)
  })

  it('tracks in-flight Side Question forks scoped by directory', () => {
    const tok = beginInFlightSideQuestionFork('/home/developer/projects/AISpace')
    assert.equal(isWithinInFlightSideQuestionFork('/home/developer/projects/AISpace'), true)
    assert.equal(isWithinInFlightSideQuestionFork('/home/developer/projects/Other'), false)
    endInFlightSideQuestionFork(tok)
    assert.equal(isWithinInFlightSideQuestionFork('/home/developer/projects/AISpace'), false)
  })

  it('builds Antigravity soft-constraint AI prompt mentioning isolation and full user-driven overrides', () => {
    const sys = buildAntigravitySideQuestionSystemPrompt({
      parentSessionId: 'ses_parent_99',
      parentTitle: 'Fix Side Panel Layout',
      anchorMessagePreview: 'Inspect RightSidePanel.tsx layout',
    })
    assert.match(sys, /Side Question/i)
    assert.match(sys, /Fix Side Panel Layout/)
    assert.match(sys, /ses_parent_99/)
    assert.match(sys, /will NOT automatically be written back to the main conversation/i)
    assert.match(sys, /unless the user explicitly asks you to/i)
  })

  it('builds clean tab titles, session titles, and Scheme 1 Main Conversation handoff payloads', () => {
    assert.equal(buildSideQuestionTabTitle('[Side Question] /btw hello world'), 'hello world')
    assert.equal(buildSideQuestionSessionTitle('/btw test side panel'), '[Side Question] test side panel')

    const draft = formatSideQuestionSendToMainDraft('Rider Setup', 'Set Rider path in Editor Settings.')
    assert.ok(draft.includes('[From Side Question: Rider Setup]'))
    assert.ok(draft.includes('Set Rider path in Editor Settings.'))

    const ctx = formatSideQuestionInjectToMainContext('Rider Setup', 'Set Rider path in Editor Settings.')
    assert.ok(ctx.includes('Rider Setup'))
    assert.ok(ctx.includes('no automatic AI reply was triggered'))
  })

  it('promotes a forked Side Question in place without duplicating or clearing history', async () => {
    markKnownSideQuestionSession('ses_forked_sq')
    let patchArgs: any = null
    let switchedAgent = ''

    const promoted = await promoteSideQuestionInPlaceFlow(
      {
        sessionId: 'ses_forked_sq',
        title: '[Side Question] Analyze ECS query allocations',
        directory: '/home/developer/projects/AISpace',
        existingMetadata: {
          sideQuestion: true,
          parentSessionId: 'ses_parent_a',
          anchorMessageId: 'msg_10',
        },
      },
      {
        updateSession: async (id, updates) => {
          patchArgs = { id, updates }
          return makeSession({
            id,
            title: updates.title || 'fallback',
            directory: updates.directory,
            metadata: updates.metadata as any,
          })
        },
        switchSessionAgent: async (_id, agent) => {
          switchedAgent = agent
        },
      }
    )

    assert.equal(patchArgs.id, 'ses_forked_sq')
    assert.equal(patchArgs.updates.title, 'Analyze ECS query allocations')
    assert.equal(patchArgs.updates.metadata.sideQuestion, false)
    assert.equal(patchArgs.updates.metadata.parentSessionId, 'ses_parent_a')
    assert.ok(typeof patchArgs.updates.metadata.promotedAt === 'number')
    assert.equal(switchedAgent, 'build')
    assert.equal(promoted.title, 'Analyze ECS query allocations')
    assert.equal(getKnownSideQuestionSessionIds().has('ses_forked_sq'), false)
    assert.equal(isUnpromotedSideQuestionSession(promoted), false)
  })

  it('scopes right panel tabs per main conversation, preserves closed tabs for reopen, and supports reorder/rename/scrub', () => {
    let threads: SideQuestionThreadRecord[] = []
    const tA1: SideQuestionThreadRecord = {
      sessionId: 'sq_a1',
      parentSessionId: 'main_a',
      parentTitle: 'Task A',
      anchorMessageId: 'msg_a1',
      anchorMessagePreview: 'How does A work?',
      title: 'Question A1',
      createdAt: 100,
      updatedAt: 200,
    }
    const tA2: SideQuestionThreadRecord = {
      sessionId: 'sq_a2',
      parentSessionId: 'main_a',
      parentTitle: 'Task A',
      title: 'Question A2',
      createdAt: 150,
      updatedAt: 300,
    }
    const tB1: SideQuestionThreadRecord = {
      sessionId: 'sq_b1',
      parentSessionId: 'main_b',
      parentTitle: 'Task B',
      title: 'Question B1',
      createdAt: 180,
      updatedAt: 400,
    }

    threads = upsertThreadRecord(threads, tA1)
    threads = upsertThreadRecord(threads, tA2)
    threads = upsertThreadRecord(threads, tB1)

    let state = createDefaultSidePanelState()
    state = openTabInSidePanel(state, resolveParentBucketKey('main_a'), 'sq_a1')
    state = openTabInSidePanel(state, resolveParentBucketKey('main_a'), 'sq_a2')
    state = openTabInSidePanel(state, resolveParentBucketKey('main_b'), 'sq_b1')

    // Switching parent views isolates tabs per main conversation
    assert.deepEqual(state.openTabIdsByParent['main_a'], ['sq_a1', 'sq_a2'])
    assert.equal(state.activeTabIdByParent['main_a'], 'sq_a2')
    assert.deepEqual(state.openTabIdsByParent['main_b'], ['sq_b1'])
    assert.equal(state.activeTabIdByParent['main_b'], 'sq_b1')

    // Drag reorder in main_a
    state = reorderSidePanelTabs(state, 'main_a', 'sq_a2', 'sq_a1', 'before')
    assert.deepEqual(state.openTabIdsByParent['main_a'], ['sq_a2', 'sq_a1'])

    // Close sq_a2 without deleting thread record; switches active tab to sq_a1
    state = closeTabInSidePanel(state, 'main_a', 'sq_a2')
    assert.deepEqual(state.openTabIdsByParent['main_a'], ['sq_a1'])
    assert.equal(state.activeTabIdByParent['main_a'], 'sq_a1')
    assert.equal(threads.some((t) => t.sessionId === 'sq_a2'), true)

    // Reopen closed tab in main_a
    state = reopenClosedTabInSidePanel(state, 'main_a', threads)
    assert.deepEqual(state.openTabIdsByParent['main_a'], ['sq_a1', 'sq_a2'])
    assert.equal(state.activeTabIdByParent['main_a'], 'sq_a2')

    // Double-click rename updates thread title cleanly
    threads = renameThreadRecord(threads, 'sq_a2', 'Renamed A2')
    assert.equal(threads.find((t) => t.sessionId === 'sq_a2')?.title, 'Renamed A2')

    // Overview splits current vs other conversations and supports query filtering
    const overview = selectOverviewThreads(threads, 'main_a', 'Renamed')
    assert.equal(overview.currentConversation.length, 1)
    assert.equal(overview.currentConversation[0].sessionId, 'sq_a2')
    assert.equal(overview.otherConversations.length, 0)

    const allOverview = selectOverviewThreads(threads, 'main_a', '')
    assert.equal(allOverview.currentConversation.length, 2)
    assert.equal(allOverview.otherConversations.length, 1)

    // Closing last tab with collapseIfEmpty collapses panel without deleting threads
    state = closeTabInSidePanel(state, 'main_b', 'sq_b1', { collapseIfEmpty: true })
    assert.equal(state.isOpen, false)
    assert.equal(state.activeTabIdByParent['main_b'], null)
    assert.equal(threads.some((t) => t.sessionId === 'sq_b1'), true)

    // Promote/Delete scrubs session cleanly from threads and all buckets
    const scrubbed = scrubSessionFromSidePanel(threads, state, 'sq_a2')
    assert.equal(scrubbed.threads.some((t) => t.sessionId === 'sq_a2'), false)
    assert.deepEqual(scrubbed.state.openTabIdsByParent['main_a'], ['sq_a1'])
    assert.equal(scrubbed.state.activeTabIdByParent['main_a'], 'sq_a1')
  })

  it('merges daemon Side Question sessions and removes promoted ones while clamping panel width', () => {
    assert.equal(clampSidePanelWidth(100), MIN_SIDE_PANEL_WIDTH)
    assert.equal(clampSidePanelWidth(5000), MAX_SIDE_PANEL_WIDTH)

    const initial: SideQuestionThreadRecord[] = [
      {
        sessionId: 'ses_was_sq_now_promoted',
        parentSessionId: 'main_1',
        title: 'Old SQ',
        createdAt: 100,
        updatedAt: 100,
      },
    ]
    const daemonSessions: Session[] = [
      makeSession({
        id: 'ses_was_sq_now_promoted',
        title: 'Old SQ',
        metadata: { sideQuestion: false, parentSessionId: 'main_1', promotedAt: 999 },
      }),
      makeSession({
        id: 'ses_daemon_sq',
        title: '[Side Question] Check build error',
        metadata: {
          sideQuestion: true,
          parentSessionId: 'main_2',
          parentTitle: 'Fix Build',
          anchorMessageId: 'msg_77',
          anchorMessagePreview: 'Run tsc',
        },
      }),
    ]

    const merged = mergeDaemonThreads(initial, daemonSessions)
    assert.equal(merged.some((t) => t.sessionId === 'ses_was_sq_now_promoted'), false)
    const recovered = merged.find((t) => t.sessionId === 'ses_daemon_sq')
    assert.ok(recovered)
    assert.equal(recovered?.parentSessionId, 'main_2')
    assert.equal(recovered?.anchorMessageId, 'msg_77')
    assert.equal(recovered?.title, 'Check build error')
  })

  it('supports opening and preserving Swarm viewMode inside the Right Side Panel', () => {
    let state = createDefaultSidePanelState()
    state = openTabInSidePanel(state, 'main_s', 'sq_1', true)
    assert.equal(state.viewModeByParent['main_s'], 'chat')

    state = openSwarmInSidePanel(state, 'main_s', true)
    assert.equal(state.isOpen, true)
    assert.equal(state.viewModeByParent['main_s'], 'swarm')

    // Closing the last Side Question tab while viewing Swarm preserves Swarm view and keeps panel open
    state = closeTabInSidePanel(state, 'main_s', 'sq_1', { collapseIfEmpty: true })
    assert.equal(state.isOpen, true)
    assert.equal(state.viewModeByParent['main_s'], 'swarm')
  })

  it('reuses tab-navigation for Ctrl+W stepping, close other/right, LIFO Ctrl+Shift+T reopen, Ctrl+Tab, and Ctrl+1..9', () => {
    const bucket = GLOBAL_RIGHT_PANEL_BUCKET
    const threads: SideQuestionThreadRecord[] = [
      { sessionId: 'w1', parentSessionId: 'main_1', kind: 'swarm-worker', swarmMemberName: 'w1', title: '@w1', createdAt: 1, updatedAt: 1 },
      { sessionId: 'w2', parentSessionId: 'main_1', kind: 'swarm-worker', swarmMemberName: 'w2', title: '@w2', createdAt: 2, updatedAt: 2 },
      { sessionId: 'w3', parentSessionId: 'main_1', kind: 'swarm-worker', swarmMemberName: 'w3', title: '@w3', createdAt: 3, updatedAt: 3 },
    ]

    let state = createDefaultSidePanelState()
    state = openTabInSidePanel(state, bucket, 'w1', true)
    state = openTabInSidePanel(state, bucket, 'w2', true)
    state = openTabInSidePanel(state, bucket, 'w3', true)

    // Ctrl+Tab & Ctrl+1..9 include [Swarm] at index 1 followed by open tabs
    const navItems = buildRightPanelNavItems({ showSwarmTab: true, openTabIds: state.openTabIdsByParent[bucket] })
    assert.deepEqual(navItems, [SWARM_PINNED_TAB_ID, 'w1', 'w2', 'w3'])
    assert.equal(getNextTabId(navItems, 'w3'), SWARM_PINNED_TAB_ID)
    assert.equal(getPrevTabId(navItems, SWARM_PINNED_TAB_ID), 'w3')
    assert.equal(getTabIdByIndex(navItems, 1), SWARM_PINNED_TAB_ID)
    assert.equal(getTabIdByIndex(navItems, 3), 'w2')

    // Ctrl+W step 1 on w3 -> closes w3, activates w2, keeps panel open
    const step1 = resolveSidePanelCtrlWAction({
      isOpen: state.isOpen,
      viewMode: state.viewModeByParent[bucket],
      activeSideSessionId: state.activeTabIdByParent[bucket],
      openTabIds: state.openTabIdsByParent[bucket],
      hasSwarmTab: true,
    })
    assert.deepEqual(step1, { type: 'close-tab', sessionId: 'w3', hasSwarmTab: true })
    state = closeTabInSidePanel(state, bucket, 'w3', { collapseIfEmpty: false, hasSwarmTab: true })
    assert.equal(state.activeTabIdByParent[bucket], 'w2')
    assert.equal(state.isOpen, true)

    // Close w2 then w1 (even while viewing chat) -> lands on 'swarm' instead of collapsing panel!
    state = closeTabInSidePanel(state, bucket, 'w2', { collapseIfEmpty: false, hasSwarmTab: true })
    assert.equal(state.activeTabIdByParent[bucket], 'w1')
    state = closeTabInSidePanel(state, bucket, 'w1', { collapseIfEmpty: false, hasSwarmTab: true })
    assert.equal(state.isOpen, true)
    assert.equal(state.viewModeByParent[bucket], 'swarm')
    assert.equal(state.activeTabIdByParent[bucket], null)

    // Ctrl+W step on [Swarm] with no chat tab active -> now closes panel
    const stepSwarm = resolveSidePanelCtrlWAction({
      isOpen: state.isOpen,
      viewMode: state.viewModeByParent[bucket],
      activeSideSessionId: state.activeTabIdByParent[bucket],
      openTabIds: state.openTabIdsByParent[bucket],
      hasSwarmTab: true,
    })
    assert.deepEqual(stepSwarm, { type: 'close-panel' })

    // Ctrl+Shift+T restores in LIFO order: w1, then w2, then w3
    state = reopenClosedTabInSidePanel(state, bucket, threads)
    assert.equal(state.activeTabIdByParent[bucket], 'w1')
    state = reopenClosedTabInSidePanel(state, bucket, threads)
    assert.equal(state.activeTabIdByParent[bucket], 'w2')
    state = reopenClosedTabInSidePanel(state, bucket, threads)
    assert.deepEqual(state.openTabIdsByParent[bucket], ['w1', 'w2', 'w3'])

    // Close tabs to right of w1 -> pushes w2, w3 to closed stack; active becomes w1
    state = closeTabsToRightInSidePanel(state, bucket, 'w1')
    assert.deepEqual(state.openTabIdsByParent[bucket], ['w1'])
    assert.equal(state.activeTabIdByParent[bucket], 'w1')

    // Reopen one and test closeOtherTabsInSidePanel
    state = reopenClosedTabInSidePanel(state, bucket, threads)
    assert.equal(state.openTabIdsByParent[bucket].length, 2)
    state = closeOtherTabsInSidePanel(state, bucket, 'w3')
    assert.deepEqual(state.openTabIdsByParent[bucket], ['w3'])
    assert.equal(state.activeTabIdByParent[bucket], 'w3')
  })

  it('loadSidePanelState moves stale legacy/v1 tabs into closed history without auto-opening them, and preserves v2 user-opened tabs', () => {
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage
    const store: Record<string, string> = {
      [SIDE_PANEL_STATE_STORAGE_KEY]: JSON.stringify({
        isOpen: true,
        isMaximized: false,
        panelWidth: 480,
        openTabIdsByParent: { [GLOBAL_RIGHT_PANEL_BUCKET]: ['stale_v1'], main_a: ['t1', 't2'], main_b: ['t2', 't3'] },
        activeTabIdByParent: { main_a: 't1', main_b: 't3' },
        closedTabIdsByParent: { main_a: ['old_1'] },
        viewModeByParent: { main_a: 'chat', main_b: 'swarm' },
      }),
    }
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v
      },
      removeItem: (k: string) => {
        delete store[k]
      },
    }
    try {
      const upgraded = loadSidePanelState()
      assert.equal(upgraded.globalTabsVersion, CURRENT_GLOBAL_TABS_VERSION)
      assert.deepEqual(upgraded.openTabIdsByParent[GLOBAL_RIGHT_PANEL_BUCKET], [])
      assert.equal(upgraded.activeTabIdByParent[GLOBAL_RIGHT_PANEL_BUCKET], null)
      assert.deepEqual(upgraded.closedTabIdsByParent[GLOBAL_RIGHT_PANEL_BUCKET], ['stale_v1', 't1', 't2', 't3', 'old_1'])
      assert.equal(upgraded.viewModeByParent[GLOBAL_RIGHT_PANEL_BUCKET], 'swarm')

      // Once at globalTabsVersion === CURRENT_GLOBAL_TABS_VERSION, explicitly opened tabs persist across reloads
      store[SIDE_PANEL_STATE_STORAGE_KEY] = JSON.stringify({
        isOpen: true,
        isMaximized: false,
        panelWidth: 480,
        globalTabsVersion: CURRENT_GLOBAL_TABS_VERSION,
        openTabIdsByParent: { [GLOBAL_RIGHT_PANEL_BUCKET]: ['active_1'] },
        activeTabIdByParent: { [GLOBAL_RIGHT_PANEL_BUCKET]: 'active_1' },
        closedTabIdsByParent: { [GLOBAL_RIGHT_PANEL_BUCKET]: ['old_1'] },
        viewModeByParent: { [GLOBAL_RIGHT_PANEL_BUCKET]: 'chat' },
      })
      const persisted = loadSidePanelState()
      assert.deepEqual(persisted.openTabIdsByParent[GLOBAL_RIGHT_PANEL_BUCKET], ['active_1'])
      assert.equal(persisted.activeTabIdByParent[GLOBAL_RIGHT_PANEL_BUCKET], 'active_1')
      assert.equal(persisted.viewModeByParent[GLOBAL_RIGHT_PANEL_BUCKET], 'chat')
    } finally {
      ;(globalThis as { localStorage?: Storage }).localStorage = prevStorage
    }
  })

  it('countSideQuestionsForMain and selectOverviewThreads exclude swarm-worker threads', () => {
    const mixed: SideQuestionThreadRecord[] = [
      { sessionId: 'sw_1', parentSessionId: 'main_x', kind: 'swarm-worker', swarmMemberName: 'w1', title: '@w1', createdAt: 10, updatedAt: 10 },
      { sessionId: 'sw_2', parentSessionId: 'main_x', kind: 'swarm-worker', swarmMemberName: 'w2', title: '@w2', createdAt: 20, updatedAt: 20 },
      { sessionId: 'sq_real', parentSessionId: 'main_x', kind: 'side-question', title: 'Real Side Question', createdAt: 30, updatedAt: 30 },
      { sessionId: 'sq_other', parentSessionId: 'main_y', title: 'Other Main SQ', createdAt: 40, updatedAt: 40 },
    ]

    assert.equal(countSideQuestionsForMain(mixed, 'main_x'), 1)
    assert.equal(countSideQuestionsForMain(mixed, 'main_z'), 0)
    assert.equal(countSideQuestionsForMain(mixed, '__draft__'), 0)

    const ov = selectOverviewThreads(mixed, 'main_x', '')
    assert.deepEqual(ov.currentConversation.map((t) => t.sessionId), ['sq_real'])
    assert.deepEqual(ov.otherConversations.map((t) => t.sessionId), ['sq_other'])
  })
})
