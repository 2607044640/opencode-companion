import { useEffect, useMemo, useRef, useState } from 'react'
import { Hash, Search, Send, ArrowDownCircle } from 'lucide-react'
import { useI18n } from '../../utils/i18n'
import { swarmApi } from '../../services/swarmApi'
import {
  extractUniqueChannels,
  formatRelativeSwarmTime,
  parseBoardTokens,
  type SwarmBoardMessage,
  type SwarmMember,
} from '../../utils/swarm-helpers'

export interface SwarmBoardTabProps {
  board: SwarmBoardMessage[]
  members: SwarmMember[]
  highlightedSeq: number | null
  onSelectSeq: (seq: number | null) => void
  onPostBoard: (text: string, channel?: string) => Promise<unknown>
}

function kindBadgeStyle(kind?: string) {
  switch (kind) {
    case 'brief':
      return 'bg-violet-500/15 text-violet-300 border-violet-500/30'
    case 'monitor':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30'
    case 'system':
      return 'bg-zinc-700/50 text-zinc-300 border-zinc-600/50'
    case 'user':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    default:
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30'
  }
}

export function SwarmBoardTab({
  board,
  members,
  highlightedSeq,
  onSelectSeq,
  onPostBoard,
}: SwarmBoardTabProps) {
  const { tr } = useI18n()
  const [selectedChannel, setSelectedChannel] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const [draftText, setDraftText] = useState('')
  const [composeChannel, setComposeChannel] = useState('main')
  const [posting, setPosting] = useState(false)
  const [postError, setPostError] = useState<string | null>(null)

  const listRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Record<number, HTMLDivElement | null>>({})

  const memberRecord = useMemo(() => {
    const out: Record<string, SwarmMember> = {}
    for (const m of members) out[m.name] = m
    return out
  }, [members])

  const channels = useMemo(() => extractUniqueChannels(board, memberRecord), [board, memberRecord])

  const filteredBoard = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return board.filter((msg) => {
      const ch = msg.channel || 'main'
      if (selectedChannel !== 'all' && ch !== selectedChannel) return false
      if (!q) return true
      const seqStr = `#${msg.seq}`
      return (
        seqStr.includes(q) ||
        msg.agent.toLowerCase().includes(q) ||
        msg.text.toLowerCase().includes(q)
      )
    })
  }, [board, selectedChannel, searchQuery])

  useEffect(() => {
    if (highlightedSeq && itemRefs.current[highlightedSeq]) {
      itemRefs.current[highlightedSeq]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [highlightedSeq, filteredBoard.length])

  useEffect(() => {
    if (autoScroll && !highlightedSeq && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [filteredBoard.length, autoScroll, highlightedSeq])

  const insertMention = (name: string) => {
    const tag = `@${name} `
    setDraftText((prev) => (prev.startsWith(tag) ? prev : `${tag}${prev}`))
  }

  const handleSend = async () => {
    const trimmed = draftText.trim()
    if (!trimmed || posting) return
    setPosting(true)
    setPostError(null)
    try {
      await onPostBoard(trimmed, composeChannel.trim() || 'main')
      setDraftText('')
      onSelectSeq(null)
    } catch (err) {
      setPostError(err instanceof Error ? err.message : String(err))
    } finally {
      setPosting(false)
    }
  }

  const screenshotLineRe = /^\s*Screenshot:\s*(.+?)\s*\|\s*(.+?)\s*$/gm

  return (
    <div className="flex flex-col h-full min-h-0 gap-3">
      {/* Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          {channels.map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setSelectedChannel(ch)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                selectedChannel === ch
                  ? 'bg-sky-600/25 border border-sky-500/50 text-sky-200'
                  : 'bg-[#141720] border border-[#232735] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {ch !== 'all' && <Hash className="w-3 h-3" />}
              <span>{ch === 'all' ? tr('全部频道', 'All') : ch}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr('搜索 #seq 或内容...', 'Search #seq or text...')}
              className="pl-8 pr-2.5 py-1 rounded-lg bg-[#11131a] border border-[#242938] text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500/50 w-44"
            />
          </div>
          <button
            type="button"
            onClick={() => setAutoScroll((p) => !p)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] cursor-pointer ${
              autoScroll
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-[#141720] border-[#242938] text-zinc-400'
            }`}
            title={tr('自动滚动到底部', 'Auto-scroll to latest')}
          >
            <ArrowDownCircle className="w-3.5 h-3.5" />
            <span>{tr('自动滚屏', 'Follow')}</span>
          </button>
        </div>
      </div>

      {/* Messages Feed */}
      <div
        ref={listRef}
        className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2 pr-1"
      >
        {filteredBoard.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-xs text-zinc-500 py-10">
            {tr('暂无留言板消息。', 'No board messages yet.')}
          </div>
        ) : (
          filteredBoard.map((msg) => {
            const isHighlighted = highlightedSeq === msg.seq
            const tokens = parseBoardTokens(msg.text)
            const shots: Array<{ path: string; caption: string }> = []
            const re = new RegExp(screenshotLineRe.source, 'gm')
            let sm: RegExpExecArray | null
            while ((sm = re.exec(msg.text)) !== null) {
              if (sm[1]) shots.push({ path: sm[1].trim(), caption: (sm[2] || '').trim() })
            }

            return (
              <div
                key={msg.seq}
                ref={(el) => {
                  itemRefs.current[msg.seq] = el
                }}
                className={`p-3 rounded-xl border transition-all ${
                  isHighlighted
                    ? 'bg-sky-950/35 border-sky-400/70 ring-1 ring-sky-400/40'
                    : 'bg-[#141720] border-[#222636]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-[#1d2230] text-sky-300 font-mono text-[11px] font-semibold">
                      #{msg.seq}
                    </span>
                    <span className="text-xs font-semibold font-mono text-zinc-100">@{msg.agent}</span>
                    {msg.kind && (
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium uppercase ${kindBadgeStyle(msg.kind)}`}>
                        {msg.kind}
                      </span>
                    )}
                    {msg.channel && msg.channel !== 'main' && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#1b1f2b] text-zinc-400 text-[10px] font-mono">
                        <Hash className="w-2.5 h-2.5" />
                        {msg.channel}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-zinc-500 font-mono" title={msg.time}>
                    {msg.time} ({formatRelativeSwarmTime(msg.time)})
                  </span>
                </div>

                <div className="text-xs text-zinc-200 whitespace-pre-wrap break-words leading-relaxed">
                  {tokens.map((seg, i) => {
                    if (seg.kind === 'mention') {
                      return (
                        <span
                          key={i}
                          className="px-1 py-0.2 rounded bg-violet-500/20 text-violet-200 font-mono font-medium"
                        >
                          {seg.value}
                        </span>
                      )
                    }
                    if (seg.kind === 'seq' && seg.refSeq) {
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => onSelectSeq(seg.refSeq!)}
                          className="px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/35 font-mono font-medium cursor-pointer"
                        >
                          {seg.value}
                        </button>
                      )
                    }
                    return <span key={i}>{seg.value}</span>
                  })}
                </div>

                {shots.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {shots.map((s) => (
                      <a
                        key={`${msg.seq}-${s.path}`}
                        href={swarmApi.getScreenshotUrl(s.path)}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-2 p-1.5 rounded-lg bg-[#0e1017] border border-[#252a3b] hover:border-sky-500/40 max-w-xs"
                      >
                        <img
                          src={swarmApi.getScreenshotUrl(s.path)}
                          alt={s.caption}
                          className="w-16 h-10 object-cover rounded"
                          loading="lazy"
                        />
                        <span className="text-[11px] text-zinc-300 line-clamp-2">{s.caption || s.path}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 p-3 rounded-xl bg-[#131620] border border-[#252a3b] flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] text-zinc-500">{tr('快捷唤醒:', 'Mention:')}</span>
            {['coordinator', 'all', ...members.filter((m) => m.name !== 'coordinator' && !m.killed).map((m) => m.name)].map(
              (target) => (
                <button
                  key={target}
                  type="button"
                  onClick={() => insertMention(target)}
                  className="px-2 py-0.5 rounded bg-[#1b1f2c] hover:bg-violet-950/60 border border-[#2a3044] hover:border-violet-500/40 text-[10px] font-mono text-zinc-300 hover:text-violet-200 cursor-pointer"
                >
                  @{target}
                </button>
              ),
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-zinc-500">#</span>
            <input
              type="text"
              value={composeChannel}
              onChange={(e) => setComposeChannel(e.target.value)}
              className="w-24 px-2 py-0.5 rounded bg-[#0e1017] border border-[#242938] text-[11px] font-mono text-zinc-300 focus:outline-none focus:border-sky-500/50"
              placeholder="main"
            />
          </div>
        </div>

        {postError && <div className="text-[11px] text-rose-400">{postError}</div>}

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSend()
              }
            }}
            placeholder={tr(
              '向共享留言板发帖（使用 @成员名 自动唤醒；Enter 发送，Shift+Enter 换行）...',
              'Post to Swarm board (@name wakes member; Enter to send, Shift+Enter newline)...',
            )}
            className="flex-1 resize-none rounded-lg bg-[#0d0f15] border border-[#242938] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500/50"
          />
          <button
            type="button"
            disabled={posting || !draftText.trim()}
            onClick={() => void handleSend()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{tr('发送', 'Post')}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
