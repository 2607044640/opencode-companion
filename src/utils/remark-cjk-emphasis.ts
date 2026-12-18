import remarkGfm from 'remark-gfm'

type Code = number | null

interface MicromarkPoint {
  line: number
  column: number
  offset: number
  _index: number
  _bufferIndex: number
}

interface MicromarkToken {
  type: string
  start: MicromarkPoint
  end: MicromarkPoint
  _open?: boolean
  _close?: boolean
}

type MicromarkEvent = ['enter' | 'exit', MicromarkToken, MicromarkContext]
type MicromarkState = (code: Code) => MicromarkState | void
type MicromarkResolver = (events: MicromarkEvent[], context: MicromarkContext) => MicromarkEvent[]

interface MicromarkConstruct {
  name?: string
  tokenize?: (
    this: MicromarkContext,
    effects: MicromarkEffects,
    ok: MicromarkState,
    nok: MicromarkState
  ) => MicromarkState
  resolveAll?: MicromarkResolver
}

interface MicromarkEffects {
  enter: (type: string) => MicromarkToken
  exit: (type: string) => MicromarkToken
  consume: (code: Code) => void
}

interface MicromarkContext {
  previous: Code
  events: MicromarkEvent[]
  sliceSerialize: (token: MicromarkToken) => string
  parser: {
    constructs: {
      attentionMarkers: { null: number[] }
      insideSpan: { null?: MicromarkConstruct[] }
    }
  }
}

interface MicromarkExtension {
  text?: Record<number, MicromarkConstruct>
  insideSpan?: { null: MicromarkConstruct[] }
  attentionMarkers?: { null: number[] }
  disable?: { null: string[] }
}

function classifyCharacter(code: Code): 1 | 2 | undefined {
  if (code === null || code <= 0 || code === 32) {
    return 1
  }
  const ch = String.fromCodePoint(code)
  if (/\s/.test(ch)) {
    return 1
  }
  if (/\p{P}|\p{S}/u.test(ch)) {
    return 2
  }
  return undefined
}

/**
 * Matches East Asian (CJK / Kana / Hangul / Bopomofo) ideographs, symbols, and fullwidth forms
 * where writers do not insert spaces around emphasis markers.
 */
function isCjkOrFullwidth(code: Code): boolean {
  if (code === null || code < 0x1100) return false
  return (
    (code >= 0x1100 && code <= 0x11ff) || // Hangul Jamo
    (code >= 0x2e80 && code <= 0x9fff) || // CJK Radicals, Symbols & Punctuation, Kana, Bopomofo, Unified Ideographs
    (code >= 0xac00 && code <= 0xd7af) || // Hangul Syllables
    (code >= 0xf900 && code <= 0xfaff) || // CJK Compatibility Ideographs
    (code >= 0xfe10 && code <= 0xfe6f) || // Vertical / CJK Compatibility / Small Form Variants
    (code >= 0xff00 && code <= 0xffef) || // Halfwidth & Fullwidth Forms
    (code >= 0x20000 && code <= 0x323af) // CJK Extensions B..H
  )
}

/**
 * Matches CJK / fullwidth punctuation and typographic quotes/dashes commonly placed
 * inside or immediately beside bold/italic spans without surrounding spaces.
 */
function isCjkPunctuation(code: Code): boolean {
  if (code === null || code < 0x2010) return false
  return (
    (code >= 0x2010 && code <= 0x2027) || // Dashes, curly quotes (“ ” ‘ ’), ellipsis
    (code >= 0x2030 && code <= 0x205e) || // Prime, reference, and general punctuation
    (code >= 0x3000 && code <= 0x303f) || // CJK Symbols & Punctuation (。、「」《》【】)
    (code >= 0xfe10 && code <= 0xfe6f) || // CJK Compatibility & Small Form Variants
    (code >= 0xff01 && code <= 0xff0f) || // Fullwidth ！＂＃＄％＆＇（）＊＋，－．／
    (code >= 0xff1a && code <= 0xff20) || // Fullwidth ：；＜＝＞？＠
    (code >= 0xff3b && code <= 0xff40) || // Fullwidth ［＼］＾＿｀
    (code >= 0xff5b && code <= 0xff65) // Fullwidth ｛｜｝～｟｠｡｢｣､･
  )
}

function spliceChunked<T>(list: T[], start: number, remove: number, items: T[]): void {
  const end = list.length
  let index = start < 0 ? (-start > end ? 0 : end + start) : start > end ? end : start
  const deleteCount = remove > 0 ? remove : 0

  if (items.length < 10000) {
    list.splice(index, deleteCount, ...items)
    return
  }

  if (deleteCount > 0) {
    list.splice(index, deleteCount)
  }
  for (let chunkStart = 0; chunkStart < items.length; chunkStart += 10000) {
    const chunk = items.slice(chunkStart, chunkStart + 10000)
    list.splice(index, 0, ...chunk)
    index += chunk.length
  }
}

function pushChunked<T>(list: T[], items: T[]): T[] {
  if (list.length > 0) {
    spliceChunked(list, list.length, 0, items)
    return list
  }
  return items
}

function resolveAllConstructs(
  constructs: ReadonlyArray<MicromarkConstruct>,
  events: MicromarkEvent[],
  context: MicromarkContext
): MicromarkEvent[] {
  const called: MicromarkResolver[] = []
  let current = events

  for (let i = 0; i < constructs.length; i++) {
    const resolve = constructs[i].resolveAll
    if (resolve && !called.includes(resolve)) {
      current = resolve(current, context)
      called.push(resolve)
    }
  }

  return current
}

function movePoint(point: MicromarkPoint, offset: number): void {
  point.column += offset
  point.offset += offset
  point._bufferIndex += offset
}

function resolveAllCjkAttention(
  events: MicromarkEvent[],
  context: MicromarkContext
): MicromarkEvent[] {
  let index = -1

  while (++index < events.length) {
    if (
      events[index][0] === 'enter' &&
      events[index][1].type === 'attentionSequence' &&
      events[index][1]._close
    ) {
      let open = index

      while (open--) {
        if (
          events[open][0] === 'exit' &&
          events[open][1].type === 'attentionSequence' &&
          events[open][1]._open &&
          context.sliceSerialize(events[open][1]).charCodeAt(0) ===
            context.sliceSerialize(events[index][1]).charCodeAt(0)
        ) {
          const openSize = events[open][1].end.offset - events[open][1].start.offset
          const closeSize = events[index][1].end.offset - events[index][1].start.offset

          if (
            (events[open][1]._close || events[index][1]._open) &&
            closeSize % 3 !== 0 &&
            (openSize + closeSize) % 3 === 0
          ) {
            continue
          }

          const use = openSize > 1 && closeSize > 1 ? 2 : 1
          const start = { ...events[open][1].end }
          const end = { ...events[index][1].start }
          movePoint(start, -use)
          movePoint(end, use)

          const openingSequence: MicromarkToken = {
            type: use > 1 ? 'strongSequence' : 'emphasisSequence',
            start,
            end: { ...events[open][1].end },
          }
          const closingSequence: MicromarkToken = {
            type: use > 1 ? 'strongSequence' : 'emphasisSequence',
            start: { ...events[index][1].start },
            end,
          }
          const text: MicromarkToken = {
            type: use > 1 ? 'strongText' : 'emphasisText',
            start: { ...events[open][1].end },
            end: { ...events[index][1].start },
          }
          const group: MicromarkToken = {
            type: use > 1 ? 'strong' : 'emphasis',
            start: { ...openingSequence.start },
            end: { ...closingSequence.end },
          }

          events[open][1].end = { ...openingSequence.start }
          events[index][1].start = { ...closingSequence.end }

          let nextEvents: MicromarkEvent[] = []
          if (events[open][1].end.offset - events[open][1].start.offset > 0) {
            nextEvents = pushChunked(nextEvents, [
              ['enter', events[open][1], context],
              ['exit', events[open][1], context],
            ])
          }

          nextEvents = pushChunked(nextEvents, [
            ['enter', group, context],
            ['enter', openingSequence, context],
            ['exit', openingSequence, context],
            ['enter', text, context],
          ])

          const insideSpan = context.parser.constructs.insideSpan.null || []
          nextEvents = pushChunked(
            nextEvents,
            resolveAllConstructs(insideSpan, events.slice(open + 1, index), context)
          )

          nextEvents = pushChunked(nextEvents, [
            ['exit', text, context],
            ['enter', closingSequence, context],
            ['exit', closingSequence, context],
            ['exit', group, context],
          ])

          let offset = 0
          if (events[index][1].end.offset - events[index][1].start.offset > 0) {
            offset = 2
            nextEvents = pushChunked(nextEvents, [
              ['enter', events[index][1], context],
              ['exit', events[index][1], context],
            ])
          }

          spliceChunked(events, open - 1, index - open + 3, nextEvents)
          index = open + nextEvents.length - offset - 2
          break
        }
      }
    }
  }

  for (let i = 0; i < events.length; i++) {
    if (events[i][1].type === 'attentionSequence') {
      events[i][1].type = 'data'
    }
  }
  return events
}

function tokenizeCjkAttention(
  this: MicromarkContext,
  effects: MicromarkEffects,
  ok: MicromarkState
): MicromarkState {
  const attentionMarkers = this.parser.constructs.attentionMarkers.null || []
  const previous = this.previous
  const before = classifyCharacter(previous)
  let marker: Code = null

  const start: MicromarkState = (code) => {
    marker = code
    effects.enter('attentionSequence')
    return inside(code)
  }

  const inside: MicromarkState = (code) => {
    if (code === marker) {
      effects.consume(code)
      return inside
    }

    const token = effects.exit('attentionSequence')
    const after = classifyCharacter(code)

    const standardOpen =
      !after ||
      (after === 2 && Boolean(before)) ||
      (code !== null && attentionMarkers.includes(code) && code !== 42 && code !== 95)
    const standardClose =
      !before ||
      (before === 2 && Boolean(after)) ||
      (previous !== null && attentionMarkers.includes(previous) && previous !== 42 && previous !== 95)

    // Relax punctuation flanking for '*' when adjacent to CJK characters or CJK punctuation,
    // without touching '_' (keeping snake_case identifiers immune to italics).
    const cjkOpen =
      marker === 42 && after === 2 && (isCjkOrFullwidth(previous) || isCjkPunctuation(code))
    const cjkClose =
      marker === 42 && before === 2 && (isCjkOrFullwidth(code) || isCjkPunctuation(previous))

    const open = standardOpen || cjkOpen
    const close = standardClose || cjkClose

    token._open = Boolean(marker === 42 ? open : open && (before || !close))
    token._close = Boolean(marker === 42 ? close : close && (after || !open))
    return ok(code)
  }

  return start
}

function resolveAllCjkStrikethrough(
  events: MicromarkEvent[],
  context: MicromarkContext
): MicromarkEvent[] {
  let index = -1

  while (++index < events.length) {
    if (
      events[index][0] === 'enter' &&
      events[index][1].type === 'strikethroughSequenceTemporary' &&
      events[index][1]._close
    ) {
      let open = index

      while (open--) {
        if (
          events[open][0] === 'exit' &&
          events[open][1].type === 'strikethroughSequenceTemporary' &&
          events[open][1]._open &&
          events[index][1].end.offset - events[index][1].start.offset ===
            events[open][1].end.offset - events[open][1].start.offset
        ) {
          events[index][1].type = 'strikethroughSequence'
          events[open][1].type = 'strikethroughSequence'

          const strikethrough: MicromarkToken = {
            type: 'strikethrough',
            start: { ...events[open][1].start },
            end: { ...events[index][1].end },
          }
          const text: MicromarkToken = {
            type: 'strikethroughText',
            start: { ...events[open][1].end },
            end: { ...events[index][1].start },
          }

          const nextEvents: MicromarkEvent[] = [
            ['enter', strikethrough, context],
            ['enter', events[open][1], context],
            ['exit', events[open][1], context],
            ['enter', text, context],
          ]

          const insideSpan = context.parser.constructs.insideSpan.null
          if (insideSpan) {
            spliceChunked(
              nextEvents,
              nextEvents.length,
              0,
              resolveAllConstructs(insideSpan, events.slice(open + 1, index), context)
            )
          }

          spliceChunked(nextEvents, nextEvents.length, 0, [
            ['exit', text, context],
            ['enter', events[index][1], context],
            ['exit', events[index][1], context],
            ['exit', strikethrough, context],
          ])

          spliceChunked(events, open - 1, index - open + 3, nextEvents)
          index = open + nextEvents.length - 2
          break
        }
      }
    }
  }

  for (let i = 0; i < events.length; i++) {
    if (events[i][1].type === 'strikethroughSequenceTemporary') {
      events[i][1].type = 'data'
    }
  }
  return events
}

function tokenizeCjkStrikethrough(
  this: MicromarkContext,
  effects: MicromarkEffects,
  ok: MicromarkState,
  nok: MicromarkState
): MicromarkState {
  const previous = this.previous
  const events = this.events
  let size = 0

  const start: MicromarkState = (code) => {
    if (previous === 126 && events[events.length - 1]?.[1]?.type !== 'characterEscape') {
      return nok(code)
    }
    effects.enter('strikethroughSequenceTemporary')
    return more(code)
  }

  const more: MicromarkState = (code) => {
    const before = classifyCharacter(previous)
    if (code === 126) {
      if (size > 1) return nok(code)
      effects.consume(code)
      size++
      return more
    }
    const token = effects.exit('strikethroughSequenceTemporary')
    const after = classifyCharacter(code)

    const cjkOpen = after === 2 && (isCjkOrFullwidth(previous) || isCjkPunctuation(code))
    const cjkClose = before === 2 && (isCjkOrFullwidth(code) || isCjkPunctuation(previous))

    token._open = !after || (after === 2 && Boolean(before)) || cjkOpen
    token._close = !before || (before === 2 && Boolean(after)) || cjkClose
    return ok(code)
  }

  return start
}

const cjkAttentionConstruct: MicromarkConstruct = {
  name: 'cjkAttention',
  tokenize: tokenizeCjkAttention,
  resolveAll: resolveAllCjkAttention,
}

const cjkStrikethroughConstruct: MicromarkConstruct = {
  name: 'cjkStrikethrough',
  tokenize: tokenizeCjkStrikethrough,
  resolveAll: resolveAllCjkStrikethrough,
}

function createCjkEmphasisExtension(): MicromarkExtension {
  return {
    disable: {
      null: ['attention', 'strikethrough'],
    },
    text: {
      42: cjkAttentionConstruct,
      95: cjkAttentionConstruct,
      126: cjkStrikethroughConstruct,
    },
    insideSpan: {
      null: [cjkAttentionConstruct, cjkStrikethroughConstruct],
    },
    attentionMarkers: {
      null: [42, 95, 126],
    },
  }
}

/**
 * Remark plugin that makes CommonMark `*` / `**` / `***` emphasis and GFM `~~`
 * strikethrough CJK-friendly at the micromark parser level — injecting ZERO invisible
 * characters (`\u200B`) or spaces so rendered text copies character-for-character cleanly.
 */
export function remarkCjkEmphasis(this: { data: () => object }): undefined {
  const data = this.data() as { micromarkExtensions?: MicromarkExtension[] }
  const micromarkExtensions =
    data.micromarkExtensions || (data.micromarkExtensions = [])
  micromarkExtensions.push(createCjkEmphasisExtension())
  return undefined
}

/**
 * Single SSOT remark plugin list shared by every ReactMarkdown view in Companion.
 */
export const COMPANION_REMARK_PLUGINS = [remarkGfm, remarkCjkEmphasis]
