import test, { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  getRelayProviders,
  saveRelayProviders,
  addRelayProvider,
  updateRelayProvider,
  deleteRelayProvider,
  parseQuotaResponse,
  fetchRelayQuota,
  formatBalance,
  aggregateBalances,
  syncRelayPresets,
  parseRelayIntake,
  RELAY_PROVIDERS_STORAGE_KEY,
  type RelayProvider,
} from './relay-billing'

function createMockStorage(initialData: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initialData))
  return {
    getItem(key: string) {
      return store.get(key) ?? null
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
    removeItem(key: string) {
      store.delete(key)
    },
    clear() {
      store.clear()
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    get length() {
      return store.size
    },
  }
}

describe('Relay Billing Utilities (relay-billing.ts)', () => {
  describe('Storage CRUD', () => {
    it('returns empty array when storage is empty or corrupt', () => {
      const emptyStorage = createMockStorage()
      assert.deepEqual(getRelayProviders(emptyStorage), [])

      const corruptStorage = createMockStorage({ [RELAY_PROVIDERS_STORAGE_KEY]: 'invalid json{' })
      assert.deepEqual(getRelayProviders(corruptStorage), [])

      const nonArrayStorage = createMockStorage({ [RELAY_PROVIDERS_STORAGE_KEY]: '{"foo":"bar"}' })
      assert.deepEqual(getRelayProviders(nonArrayStorage), [])
    })

    it('adds a new provider and assigns default rates', () => {
      const storage = createMockStorage()
      const p = addRelayProvider(
        {
          name: 'StationX',
          baseUrl: 'https://api.stationx.com',
          apiKey: 'sk-test123456',
          redeemUrl: 'https://stationx.com/redeem',
          currency: 'CNY',
        },
        storage
      )

      assert.ok(p.id.startsWith('relay_'))
      assert.equal(p.name, 'StationX')
      assert.equal(p.currency, 'CNY')
      assert.equal(p.quotaRate, 500_000)
      assert.equal(p.cnyRate, 7.2)

      const stored = getRelayProviders(storage)
      assert.equal(stored.length, 1)
      assert.equal(stored[0].id, p.id)
    })

    it('updates an existing provider', () => {
      const storage = createMockStorage()
      const p = addRelayProvider(
        {
          name: 'Old Station',
          baseUrl: 'https://api.old.com',
          apiKey: 'sk-old',
          currency: 'USD',
        },
        storage
      )

      const updated = updateRelayProvider(p.id, { name: 'New Station', balance: 52.4 }, storage)
      assert.equal(updated.length, 1)
      assert.equal(updated[0].name, 'New Station')
      assert.equal(updated[0].balance, 52.4)
    })

    it('deletes an existing provider', () => {
      const storage = createMockStorage()
      const p1 = addRelayProvider({ name: 'S1', baseUrl: 'https://s1.com', apiKey: 'k1', currency: 'USD' }, storage)
      const p2 = addRelayProvider({ name: 'S2', baseUrl: 'https://s2.com', apiKey: 'k2', currency: 'CNY' }, storage)

      const remaining = deleteRelayProvider(p1.id, storage)
      assert.equal(remaining.length, 1)
      assert.equal(remaining[0].id, p2.id)
    })
  })

  describe('Quota Response Parsing', () => {
    const baseProvider: RelayProvider = {
      id: 'test',
      name: 'Test',
      baseUrl: 'https://api.test.com',
      apiKey: 'key',
      currency: 'USD',
      quotaRate: 500_000,
      cnyRate: 7.2,
    }

    it('parses OpenAI/OneAPI subscription format in USD', () => {
      const res = parseQuotaResponse(
        {
          object: 'billing_subscription',
          hard_limit_usd: 25.5,
          total_usage: 5.5,
        },
        baseProvider
      )
      assert.equal(res.balance, 20.0)
      assert.equal(res.totalQuota, 25.5)
      assert.equal(res.usedQuota, 5.5)
    })

    it('parses OpenAI/OneAPI subscription format in CNY', () => {
      const cnyProvider: RelayProvider = { ...baseProvider, currency: 'CNY' }
      const res = parseQuotaResponse(
        {
          object: 'billing_subscription',
          hard_limit_usd: 10.0,
          total_usage: 0,
        },
        cnyProvider
      )
      // 10.0 USD * 7.2 = 72.0 CNY
      assert.equal(res.balance, 72.0)
    })

    it('parses NewAPI raw quota integer format', () => {
      // 5,000,000 quota / 500,000 = $10.00 USD
      const res = parseQuotaResponse({ quota: 5_000_000 }, baseProvider)
      assert.equal(res.balance, 10.0)
      assert.equal(res.totalQuota, 5_000_000)

      // In CNY: $10 * 7.2 = ¥72.00
      const cnyRes = parseQuotaResponse({ data: { quota: 5_000_000 } }, { ...baseProvider, currency: 'CNY' })
      assert.equal(cnyRes.balance, 72.0)
    })

    it('parses direct balance field', () => {
      const res = parseQuotaResponse({ balance: 88.5 }, baseProvider)
      assert.equal(res.balance, 88.5)

      const nested = parseQuotaResponse({ data: { balance: 99.9 } }, baseProvider)
      assert.equal(nested.balance, 99.9)
    })

    it('handles invalid or empty payload gracefully', () => {
      const res = parseQuotaResponse(null, baseProvider)
      assert.equal(res.balance, 0)

      const empty = parseQuotaResponse({}, baseProvider)
      assert.equal(empty.balance, 0)
    })

    it('parses TokenShop and GGUU /v1/usage balance responses', () => {
      // TokenShop positive balance
      const tsUsage = {
        balance: 11.09801688,
        daily_usage: [{ date: '2026-09-04', requests: 7, total_tokens: 4360, cost: 0.018412 }],
      }
      const res1 = parseQuotaResponse(tsUsage, baseProvider)
      assert.equal(res1.balance, 11.10)
      assert.equal(res1.isUnmetered, false)

      // GGUU negative / overdraft balance
      const gguuUsage = {
        balance: -0.01303133,
        daily_usage: [{ date: '2026-09-07', requests: 93, cost: 1.16866 }],
      }
      const res2 = parseQuotaResponse(gguuUsage, baseProvider)
      assert.equal(res2.balance, -0.01)
      assert.equal(res2.isUnmetered, false)
    })

    it('parses model catalog probe response as connected $0.00 station', () => {
      const modelsData = {
        object: 'list',
        data: [{ id: 'grok-4.5', object: 'model' }, { id: 'grok-4.6', object: 'model' }],
      }
      const res = parseQuotaResponse(modelsData, baseProvider)
      assert.equal(res.balance, 0)
      assert.equal(res.isUnmetered, false)
      assert.equal(res.note, '已连接 ($0.00)')
    })

    it('detects abnormal unlimited sentinels and balances exceeding MAX_REASONABLE_BALANCE_USD', () => {
      // 100,000,000 NewAPI unlimited sentinel
      const res1 = parseQuotaResponse(
        {
          object: 'billing_subscription',
          hard_limit_usd: 100_000_000,
          total_usage: 0,
        },
        baseProvider
      )
      assert.equal(res1.isAbnormal, true)
      assert.equal(res1.balance, 0)

      // Direct balance exceeding ceiling limit
      const res2 = parseQuotaResponse({ balance: 99_999_999 }, baseProvider)
      assert.equal(res2.isAbnormal, true)
      assert.equal(res2.balance, 0)

      // Normal balance passes through
      const res3 = parseQuotaResponse(
        {
          object: 'billing_subscription',
          hard_limit_usd: 5.5,
          total_usage: 0.5,
        },
        baseProvider
      )
      assert.equal(res3.isAbnormal, undefined)
      assert.equal(res3.balance, 5.0)
    })
  })

  describe('fetchRelayQuota Mock Tests', () => {
    it('returns error when base URL is empty', async () => {
      const res = await fetchRelayQuota({
        id: 'p1',
        name: 'Empty',
        baseUrl: '   ',
        apiKey: 'sk',
        currency: 'CNY',
      })
      assert.equal(res.ok, false)
      assert.equal(res.error, 'Base URL is empty')
    })

    it('fetches quota successfully with mock fetch', async () => {
      const mockFetch = (async (url: string | URL | Request) => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            hard_limit_usd: 15.0,
            total_usage: 0,
          }),
        } as unknown as Response
      }) as typeof fetch

      const res = await fetchRelayQuota(
        {
          id: 'p1',
          name: 'Mock',
          baseUrl: 'https://relay.example.com',
          apiKey: 'sk-secret',
          currency: 'USD',
        },
        mockFetch
      )

      assert.equal(res.ok, true)
      assert.equal(res.balance, 15.0)
      assert.equal(res.currency, 'USD')
    })

    it('handles HTTP error failure gracefully', async () => {
      const mockFetch = (async () => {
        return {
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
        } as unknown as Response
      }) as typeof fetch

      const res = await fetchRelayQuota(
        {
          id: 'p1',
          name: 'Mock Fail',
          baseUrl: 'https://relay.example.com',
          apiKey: 'bad-key',
          currency: 'CNY',
        },
        mockFetch
      )

      assert.equal(res.ok, false)
      assert.ok(res.error?.includes('401'))
    })
  })

  describe('Formatting & Aggregation', () => {
    it('formats USD and CNY balances', () => {
      assert.equal(formatBalance(12.345, 'USD'), '$12.35')
      assert.equal(formatBalance(86.5, 'CNY'), '¥86.50')
      assert.equal(formatBalance(undefined, 'CNY'), '--')
      assert.equal(formatBalance(NaN, 'USD'), '--')
    })

    it('aggregates balances across providers', () => {
      // Empty list
      const empty = aggregateBalances([])
      assert.equal(empty.hasProviders, false)
      assert.equal(empty.totalFormatted, 'Relay Hub')

      // Single CNY
      const cnyOnly = aggregateBalances([
        { id: '1', name: 'TS', baseUrl: 'b', apiKey: 'k', currency: 'CNY', balance: 86.5 },
      ])
      assert.equal(cnyOnly.hasProviders, true)
      assert.equal(cnyOnly.totalFormatted, '¥86.50')

      // Mixed CNY and USD
      const mixed = aggregateBalances([
        { id: '1', name: 'TS', baseUrl: 'b', apiKey: 'k', currency: 'CNY', balance: 86.5 },
        { id: '2', name: 'OA', baseUrl: 'b', apiKey: 'k', currency: 'USD', balance: 12.3 },
      ])
      assert.equal(mixed.hasProviders, true)
      assert.equal(mixed.cny, 86.5)
      assert.equal(mixed.usd, 12.3)
      assert.equal(mixed.totalFormatted, '¥86.5 + $12.3')

      // Error / loading status propagation
      const statusCheck = aggregateBalances([
        { id: '1', name: 'TS', baseUrl: 'b', apiKey: 'k', currency: 'CNY', status: 'error' },
        { id: '2', name: 'OA', baseUrl: 'b', apiKey: 'k', currency: 'USD', status: 'loading' },
      ])
      assert.equal(statusCheck.hasError, true)
      assert.equal(statusCheck.isLoading, true)
    })
  })

  describe('syncRelayPresets', () => {
    it('populates empty storage with preset stations and purges NovAI and TokenShop', async () => {
      // Storage has stale NovAI and TokenShop entries
      const storage = createMockStorage({
        [RELAY_PROVIDERS_STORAGE_KEY]: JSON.stringify([
          {
            id: 'relay_novai',
            name: 'NovAI (Once)',
            baseUrl: 'https://once-cf.novai.su',
            apiKey: 'sk-old-nova',
            currency: 'USD',
          },
          {
            id: 'relay_tokenshop',
            name: 'TokenShop',
            baseUrl: 'https://tokenshop.homes',
            apiKey: 'sk-old-ts',
            currency: 'USD',
          },
        ]),
      })
      const mockFetch = (async () => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            presets: [
              {
                id: 'relay_llmfree',
                name: 'TokenFree (gpt-6.2-sol)',
                baseUrl: 'https://llmfree.work',
                apiKey: 'sk-llmfree',
                redeemUrl: 'https://llmfree.work/redeem',
                currency: 'USD',
              },
              {
                id: 'relay_wending',
                name: '稳定中转',
                baseUrl: 'https://xn--fiq104an1x80s.com',
                apiKey: 'sk-wending',
                redeemUrl: 'https://xn--fiq104an1x80s.com/redeem',
                currency: 'USD',
              },
            ],
          }),
        } as unknown as Response
      }) as typeof fetch

      const res = await syncRelayPresets(storage, mockFetch)
      // Stale NovAI and TokenShop must be purged! Only LLMFree and 稳定中转 remain
      assert.equal(res.length, 2)
      assert.equal(res[0].id, 'relay_llmfree')
      assert.equal(res[1].id, 'relay_wending')
      assert.equal(res.some((p) => p.baseUrl.includes('novai')), false)
      assert.equal(res.some((p) => p.baseUrl.includes('tokenshop')), false)
      assert.equal(getRelayProviders(storage).length, 2)
    })

    it('merges presets into existing storage without duplicating', async () => {
      const storage = createMockStorage()
      addRelayProvider(
        {
          name: 'LLMFree',
          baseUrl: 'https://llmfree.work',
          apiKey: '',
          currency: 'USD',
        },
        storage
      )

      const mockFetch = (async () => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            presets: [
              {
                id: 'relay_llmfree',
                name: 'TokenFree (gpt-6.2-sol)',
                baseUrl: 'https://llmfree.work',
                apiKey: 'sk-updated',
                redeemUrl: 'https://llmfree.work/redeem',
                currency: 'USD',
              },
              {
                id: 'relay_wending',
                name: '稳定中转',
                baseUrl: 'https://xn--fiq104an1x80s.com',
                apiKey: 'sk-wending',
                currency: 'USD',
              },
            ],
          }),
        } as unknown as Response
      }) as typeof fetch

      const res = await syncRelayPresets(storage, mockFetch)
      assert.equal(res.length, 2)
      // Existing LLMFree had empty key, updated with preset key and name
      const p = res.find((item) => item.baseUrl.includes('llmfree.work'))
      assert.equal(p?.apiKey, 'sk-updated')
      assert.equal(p?.name, 'TokenFree (gpt-6.2-sol)')
      assert.equal(p?.redeemUrl, 'https://llmfree.work/redeem')
    })

    it('auto-normalizes mcdesign.cn provider to 词元超市 and wallet redeemUrl', async () => {
      const storage = createMockStorage()
      addRelayProvider(
        {
          name: 'api.mcdesign.cn (gpt-6.1-sol)',
          baseUrl: 'https://api.mcdesign.cn',
          apiKey: 'sk-mcdesign',
          redeemUrl: 'https://api.mcdesign.cn/redeem',
          currency: 'USD',
        },
        storage
      )

      const mockFetch = (async () => {
        return {
          ok: true,
          json: async () => ({ presets: [] }),
        } as unknown as Response
      }) as typeof fetch

      const res = await syncRelayPresets(storage, mockFetch)
      const p = res.find((item) => item.baseUrl.includes('mcdesign.cn'))
      assert.equal(p?.name, '词元超市 (gpt-6.1-sol)')
      assert.equal(p?.redeemUrl, 'https://api.mcdesign.cn/wallet')
    })

    it('preserves user-edited apiKey/name/redeemUrl across reload syncs', async () => {
      const storage = createMockStorage()
      const edited = addRelayProvider(
        {
          name: 'TokenFree (Custom)',
          baseUrl: 'https://llmfree.work',
          apiKey: 'sk-user-edited-key-1234',
          redeemUrl: 'https://llmfree.work/usage',
          currency: 'USD',
          manualOverride: true,
        },
        storage
      )

      const mockFetch = (async () => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            presets: [
              {
                id: 'relay_llmfree',
                name: 'TokenFree (grok-4.7)',
                baseUrl: 'https://llmfree.work',
                apiKey: 'sk-stale-preset-key-9999',
                redeemUrl: 'https://llmfree.work/redeem',
                currency: 'USD',
              },
            ],
          }),
        } as unknown as Response
      }) as typeof fetch

      const afterSync = await syncRelayPresets(storage, mockFetch)
      const p = afterSync.find((item) => item.id === edited.id)
      assert.equal(p?.apiKey, 'sk-user-edited-key-1234')
      assert.equal(p?.name, 'TokenFree (Custom)')
      assert.equal(p?.redeemUrl, 'https://llmfree.work/usage')

      // Even without manualOverride flag, a non-empty user key is not overwritten by stale presets
      const legacyCustom = addRelayProvider(
        {
          name: 'Legacy Custom',
          baseUrl: 'https://custom-relay.example.com',
          apiKey: 'sk-legacy-custom-key',
          currency: 'USD',
        },
        storage
      )
      const mockFetch2 = (async () => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            presets: [
              {
                id: 'relay_legacy',
                name: 'Preset Name',
                baseUrl: 'https://custom-relay.example.com',
                apiKey: 'sk-preset-overwrite-attempt',
                currency: 'USD',
              },
            ],
          }),
        } as unknown as Response
      }) as typeof fetch
      const afterSync2 = await syncRelayPresets(storage, mockFetch2)
      const p2 = afterSync2.find((item) => item.id === legacyCustom.id)
      assert.equal(p2?.apiKey, 'sk-legacy-custom-key')
    })
  })

  describe('parseRelayIntake (Smart URL & Key Parsing)', () => {
    it('returns null for empty or invalid text', () => {
      assert.equal(parseRelayIntake(''), null)
      assert.equal(parseRelayIntake('just some random text without urls'), null)
    })

    it('parses bare /redeem url and normalizes origin', () => {
      const res = parseRelayIntake('https://xn--fiq104an1x80s.com/redeem')
      assert.ok(res)
      assert.equal(res.baseUrl, 'https://xn--fiq104an1x80s.com')
      assert.equal(res.redeemUrl, 'https://xn--fiq104an1x80s.com/redeem')
      assert.equal(res.name, '稳定中转')
    })

    it('parses markdown links with keys url and sk-... key', () => {
      const input = `
[API Keys - 稳定中转.com](https://xn--fiq104an1x80s.com/keys)
sk-example-key-1234567890abcdef1234567890
[稳定中转.com - AI API Gateway](https://xn--fiq104an1x80s.com/redeem)
`
      const res = parseRelayIntake(input)
      assert.ok(res)
      assert.equal(res.baseUrl, 'https://xn--fiq104an1x80s.com')
      assert.equal(res.redeemUrl, 'https://xn--fiq104an1x80s.com/redeem')
      assert.equal(res.apiKey, 'sk-example-key-1234567890abcdef1234567890')
      assert.equal(res.name, '稳定中转.com')
    })

    it('parses generic relay and local gateway urls', () => {
      const res1 = parseRelayIntake('https://myai.org/redeem sk-example-key-abcdef1234567890')
      assert.ok(res1)
      assert.equal(res1.baseUrl, 'https://myai.org')
      assert.equal(res1.name, 'Myai')
      assert.equal(res1.apiKey, 'sk-example-key-abcdef1234567890')

      const res2 = parseRelayIntake('http://127.0.0.1:3000')
      assert.ok(res2)
      assert.equal(res2.baseUrl, 'http://127.0.0.1:3000')
      assert.equal(res2.name, 'Local New API')
    })

    it('parses markdown link for 词元超市 and wallet redeemUrl', () => {
      const res = parseRelayIntake('[词元超市](https://api.mcdesign.cn/wallet)')
      assert.ok(res)
      assert.equal(res.baseUrl, 'https://api.mcdesign.cn')
      assert.equal(res.redeemUrl, 'https://api.mcdesign.cn/wallet')
      assert.equal(res.name, '词元超市')
    })
  })
})
