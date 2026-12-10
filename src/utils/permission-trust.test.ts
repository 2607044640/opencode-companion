import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_TRUST_MINUTES,
  TRUST_INFINITE_MINUTES,
  TRUST_SLIDER_MAX_MINUTES,
  clearSessionTrust,
  formatRemainingTrustTime,
  formatTrustDurationLabel,
  getSessionTrustStatus,
  isRelayTrusted,
  pruneExpiredSessionTrusts,
  resolveRelayVendor,
  setRelayTrusted,
  setSessionTrust,
  shouldAutoApprovePermission,
  sliderValueToTrustMinutes,
  toggleRelayTrusted,
  trustMinutesToSliderValue,
} from './permission-trust'
import type { RelayProvider } from './relay-billing'

class MemoryStorage implements Storage {
  private map = new Map<string, string>()
  get length(): number {
    return this.map.size
  }
  clear(): void {
    this.map.clear()
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

const relays: RelayProvider[] = [
  {
    id: 'relay_portdan',
    name: 'Portdan-GPT6-Astra (gpt-6-astra)',
    baseUrl: 'https://portdan.example.com',
    apiKey: 'sk-test-1',
    currency: 'USD',
  },
  {
    id: 'relay_tokenfree',
    name: 'TokenFree (gpt-6.2-sol)',
    baseUrl: 'https://tokenfree.example.com',
    apiKey: 'sk-test-2',
    currency: 'USD',
  },
]

test('resolveRelayVendor matches exact, minor-version-normalized, and provider models', () => {
  const tokenfree = resolveRelayVendor({ providerID: 'obsidian', modelID: 'gpt-6.2-sol' }, relays)
  assert.equal(tokenfree?.relayId, 'relay_tokenfree')
  assert.equal(tokenfree?.vendorKey, 'relay:relay_tokenfree')

  // Real-world case: obsidian/gpt-6.2-astra vs card "Portdan-GPT6-Astra (gpt-6-astra)"
  const portdan = resolveRelayVendor({ providerID: 'obsidian', modelID: 'gpt-6.2-astra' }, relays)
  assert.equal(portdan?.relayId, 'relay_portdan')
  assert.equal(portdan?.vendorKey, 'relay:relay_portdan')

  const other = resolveRelayVendor({ providerID: 'anthropic', modelID: 'claude-4' }, relays)
  assert.equal(other?.relayId, undefined)
  assert.equal(other?.vendorKey, 'provider:anthropic')
})

test('per-manufacturer temporary session trust respects expiry, cancellation, and session/vendor isolation', () => {
  const storage = new MemoryStorage()
  const t0 = 1_700_000_000_000
  const tokenfree = resolveRelayVendor({ providerID: 'obsidian', modelID: 'gpt-6.2-sol' }, relays)!
  const portdan = resolveRelayVendor({ providerID: 'obsidian', modelID: 'gpt-6.2-astra' }, relays)!

  setSessionTrust(
    {
      sessionID: 'ses_A',
      vendorKey: tokenfree.vendorKey,
      vendorLabel: tokenfree.label,
      durationMinutes: DEFAULT_TRUST_MINUTES,
      now: t0,
    },
    storage,
  )

  // Trusted immediately and before 60 minutes elapse for ses_A + TokenFree
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_A', vendor: tokenfree, now: t0 + 30 * 60_000 }, storage), true)
  const midStatus = getSessionTrustStatus('ses_A', tokenfree.vendorKey, t0 + 30 * 60_000, storage)
  assert.equal(midStatus.trusted, true)
  assert.equal(formatRemainingTrustTime(midStatus.entry!.expiresAt, t0 + 30 * 60_000), '30:00')

  // Switching session does NOT carry over trust
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_B', vendor: tokenfree, now: t0 + 60_000 }, storage), false)

  // Switching vendor in the same session to Portdan stops trusting unless Portdan is also trusted
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_A', vendor: portdan, now: t0 + 60_000 }, storage), false)
  const mismatch = getSessionTrustStatus('ses_A', portdan.vendorKey, t0 + 60_000, storage)
  assert.equal(mismatch.trusted, false)
  assert.equal(mismatch.mismatchVendor, true)

  // Expired after 1 hour
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_A', vendor: tokenfree, now: t0 + 60 * 60_000 }, storage), false)
  assert.equal(pruneExpiredSessionTrusts(t0 + 60 * 60_000, storage), 1)

  // Infinite duration on Portdan in ses_A never expires by time, and can be manually cancelled per vendor
  setSessionTrust(
    {
      sessionID: 'ses_A',
      vendorKey: portdan.vendorKey,
      vendorLabel: portdan.label,
      durationMinutes: TRUST_INFINITE_MINUTES,
      now: t0,
    },
    storage,
  )
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_A', vendor: portdan, now: t0 + 100 * 3600_000 }, storage), true)
  const infStatus = getSessionTrustStatus('ses_A', portdan.vendorKey, t0 + 100 * 3600_000, storage)
  assert.equal(formatRemainingTrustTime(infStatus.entry!.expiresAt), '∞')

  clearSessionTrust('ses_A', portdan.vendorKey, storage)
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_A', vendor: portdan, now: t0 + 1000 }, storage), false)
})

test('permanent relay API trust applies across sessions and can be toggled off', () => {
  const storage = new MemoryStorage()
  const tokenfree = resolveRelayVendor({ providerID: 'obsidian', modelID: 'gpt-6.2-sol' }, relays)!
  const portdan = resolveRelayVendor({ providerID: 'obsidian', modelID: 'gpt-6.2-astra' }, relays)!

  setRelayTrusted('relay_tokenfree', true, storage)
  assert.equal(isRelayTrusted('relay_tokenfree', storage), true)
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_1', vendor: tokenfree }, storage), true)
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_2', vendor: tokenfree }, storage), true)
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_1', vendor: portdan }, storage), false)

  toggleRelayTrusted('relay_tokenfree', storage)
  assert.equal(isRelayTrusted('relay_tokenfree', storage), false)
  assert.equal(shouldAutoApprovePermission({ sessionID: 'ses_1', vendor: tokenfree }, storage), false)
})

test('slider conversion maps rightmost notch to infinite sentinel and back', () => {
  assert.equal(sliderValueToTrustMinutes(60), 60)
  assert.equal(sliderValueToTrustMinutes(TRUST_SLIDER_MAX_MINUTES), TRUST_INFINITE_MINUTES)
  assert.equal(trustMinutesToSliderValue(TRUST_INFINITE_MINUTES), TRUST_SLIDER_MAX_MINUTES)
  assert.equal(trustMinutesToSliderValue(undefined), DEFAULT_TRUST_MINUTES)
  assert.equal(formatTrustDurationLabel(TRUST_INFINITE_MINUTES, true), '∞（无限时间）')
  assert.equal(formatTrustDurationLabel(60, true), '1 小时（60 分钟）')
})
