import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { setActiveBackendMode } from '../services/api'
import { findSelectedProject, isProjectSelected, resolveDraftSessionLaunch } from './app-helpers'
import type { Project } from '../types/opencode'

const sampleProjects: Project[] = [
  {
    id: '53aa51360d45a83713b344d0fec6eb07e226c45b',
    name: 'APISpace',
    worktree: '/home/developer/projects/APISpace',
    associatedIds: ['53aa51360d45a83713b344d0fec6eb07e226c45b', 'win_apispace_1'],
  },
  {
    id: 'af780317cdbe4ad0e34fd43acd12b34ac3093bed',
    name: 'AISpace',
    worktree: '/home/developer/projects/AISpace',
    associatedIds: ['af780317cdbe4ad0e34fd43acd12b34ac3093bed'],
  },
]

describe('workspace selection helpers (single active invariant)', () => {
  beforeEach(() => {
    setActiveBackendMode('linux')
  })

  test('selects zero projects when selectedProjectId is null or global (never two at once)', () => {
    for (const id of [null, 'global']) {
      const selected = sampleProjects.filter((p) => isProjectSelected(p, id))
      assert.equal(selected.length, 0)
      assert.equal(findSelectedProject(sampleProjects, id), null)
    }
  })

  test('selects at most one project by id, name, or associatedId', () => {
    const byId = sampleProjects.filter((p) => isProjectSelected(p, 'win_apispace_1'))
    assert.deepEqual(byId.map((p) => p.name), ['APISpace'])

    const byName = sampleProjects.filter((p) => isProjectSelected(p, 'AISpace'))
    assert.deepEqual(byName.map((p) => p.name), ['AISpace'])
  })

  test('resolveDraftSessionLaunch adapts default APISpace root to active backend mode', () => {
    const linuxLaunch = resolveDraftSessionLaunch('hello', undefined, null, sampleProjects)
    assert.equal(linuxLaunch.projectDirectory, '/home/developer/projects/APISpace')

    setActiveBackendMode('windows')
    const winLaunch = resolveDraftSessionLaunch('hello', undefined, null, sampleProjects)
    assert.equal(winLaunch.projectDirectory, 'C:/APISpace')
  })
})
