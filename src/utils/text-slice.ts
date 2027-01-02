// Slice the front of a string without splitting UTF-16 surrogate pairs (e.g. emoji).
export function safeSliceFront(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str
  let len = maxLen
  if (/[\uD800-\uDBFF]$/.test(str.slice(0, len))) {
    len -= 1
  }
  return str.slice(0, len)
}

// Slice the tail of a string without splitting UTF-16 surrogate pairs.
export function safeSliceTail(str: string, tailLen: number): string {
  if (str.length <= tailLen) return str
  let start = str.length - tailLen
  if (/^[\uDC00-\uDFFF]/.test(str.slice(start))) {
    start += 1
  }
  return str.slice(start)
}

// Strip host dispatch headers ([CALLER=HOST ...]) and unwrap <user_intent> envelopes when present.
export function stripDispatchEnvelope(text?: string | null): string {
  if (!text) return ''
  let clean = text.trim()
  while (clean.startsWith('[CALLER=HOST')) {
    const closeIdx = clean.indexOf(']')
    if (closeIdx === -1) break
    clean = clean.slice(closeIdx + 1).trimStart()
  }
  const intentMatch = clean.match(/<user_intent>\s*([\s\S]*?)\s*<\/user_intent>/i)
  if (intentMatch && intentMatch[1]?.trim()) {
    return intentMatch[1].trim()
  }
  return clean
}
