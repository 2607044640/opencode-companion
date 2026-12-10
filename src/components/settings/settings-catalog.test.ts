import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  GENERAL_SETTING_CATEGORIES,
  GENERAL_SETTINGS_CATALOG,
  TRUST_PRESET_MINUTES,
  filterGeneralSettings,
  getGeneralCategoryMeta,
} from './settings-catalog'

describe('settings-catalog', () => {
  it('includes permissionTrustMinutes under the trust category so trust duration is easy to find', () => {
    const trustIds = filterGeneralSettings('trust', '')
    assert.ok(trustIds.includes('permissionTrustMinutes'))

    const searchByCn = filterGeneralSettings('all', '信任时间')
    assert.deepEqual(searchByCn, ['permissionTrustMinutes'])

    const searchByEn = filterGeneralSettings('all', 'trust duration')
    assert.deepEqual(searchByEn, ['permissionTrustMinutes'])
  })

  it('supports multi-token search and category filtering across all general settings', () => {
    const allIds = filterGeneralSettings('all', '')
    assert.equal(allIds.length, GENERAL_SETTINGS_CATALOG.length)

    const sideButtons = filterGeneralSettings('all', '侧键 后退')
    assert.deepEqual(sideButtons, ['mouseSideButtonNavigation'])

    const dialogueOnly = filterGeneralSettings('dialogue', 'Ctrl+Shift+O')
    assert.deepEqual(dialogueOnly, ['dialogueExpandActions'])

    // Filtering inside a non-matching category excludes items from other categories
    const mismatch = filterGeneralSettings('navigation', 'permissionTrustMinutes')
    assert.deepEqual(mismatch, [])
  })

  it('exposes category metadata and preset durations including infinite (0)', () => {
    assert.ok(GENERAL_SETTING_CATEGORIES.some((c) => c.id === 'trust'))
    assert.ok(TRUST_PRESET_MINUTES.includes(60))
    assert.ok(TRUST_PRESET_MINUTES.includes(0))
    assert.equal(getGeneralCategoryMeta('trust').id, 'trust')
  })
})
