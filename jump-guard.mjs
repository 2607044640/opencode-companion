import crypto from 'node:crypto'

const PREFETCH_VALUE_RE = /prefetch|preview|prerender/i

/**
 * Returns true when HTTP request headers indicate a speculative prefetch,
 * preview, or prerender request that must not trigger side effects.
 */
export function isPrefetchRequest(headers = {}) {
  if (!headers || typeof headers !== 'object') return false
  for (const key of ['sec-purpose', 'purpose', 'x-moz']) {
    const raw = headers[key]
    const value = Array.isArray(raw) ? raw.join(', ') : String(raw || '')
    if (PREFETCH_VALUE_RE.test(value)) {
      return true
    }
  }
  return false
}

/**
 * Creates a single-use, short-lived ticket store binding /jump handoffs to
 * a freshly loaded companion entry page rather than restored history tabs.
 */
export function createJumpTicketStore({ ttlMs = 5000 } = {}) {
  const tickets = new Map()

  const purgeExpired = (now) => {
    for (const [id, entry] of tickets.entries()) {
      if (now > entry.expiresAt) {
        tickets.delete(id)
      }
    }
  }

  return {
    issueTicket(sessionId = '', now = Date.now()) {
      purgeExpired(now)
      const ticket = crypto.randomUUID()
      tickets.set(ticket, {
        sessionId: String(sessionId || ''),
        expiresAt: now + ttlMs,
      })
      return ticket
    },

    consumeTicket(ticket, sessionId = '', now = Date.now()) {
      purgeExpired(now)
      if (!ticket || typeof ticket !== 'string') return false
      const entry = tickets.get(ticket)
      if (!entry) return false
      tickets.delete(ticket)
      if (now > entry.expiresAt) return false
      return entry.sessionId === String(sessionId || '')
    },
  }
}

/**
 * Injects window.__OC_JUMP_TICKET__ at the top of <head> so the inline boot
 * redirect script can attach the one-time ticket when handoff is allowed.
 */
export function injectJumpTicketIntoHtml(html, ticket) {
  const source = String(html || '')
  const serialized = JSON.stringify(String(ticket || '')).replace(/</g, '\\u003c')
  const snippet = `<script>window.__OC_JUMP_TICKET__ = ${serialized};</script>`
  if (/<head(?:\s[^>]*)?>/i.test(source)) {
    return source.replace(/<head(?:\s[^>]*)?>/i, (match) => `${match}\n    ${snippet}`)
  }
  if (/<\/head>/i.test(source)) {
    return source.replace(/<\/head>/i, `    ${snippet}\n  </head>`)
  }
  return `${snippet}\n${source}`
}
