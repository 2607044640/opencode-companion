export type BackendMode = 'linux' | 'windows'

export interface BackendModeStatus {
  ok: boolean
  mode: BackendMode
  port: number
  switching: boolean
  lastError: string | null
  windowsOnly?: boolean
  error?: string
}

export const JAIL_PROJECT_ROOTS: Readonly<Record<string, string>> = {
  apispace: '/home/developer/projects/APISpace',
  obsidiannote: '/home/developer/projects/ObsidianNote',
  obsidiandev: '/home/developer/projects/ObsidianDev',
  aispace: '/home/developer/projects/AISpace',
}

export const CANONICAL_WINDOWS_ROOTS: Readonly<Record<string, string>> = {
  apispace: 'C:/APISpace',
  obsidiannote: 'C:/ObsidianNote',
  obsidiandev: 'C:/ObsidianDev',
  aispace: 'C:/Godot/AISpace',
}

const INPUT_TO_CANONICAL_KEY: Readonly<Record<string, string>> = {
  apispace: 'apispace',
  '/home/developer/projects/apispace': 'apispace',
  '/workspace/projects/apispace': 'apispace',
  'c:/apispace': 'apispace',
  obsidiannote: 'obsidiannote',
  '/home/developer/projects/obsidiannote': 'obsidiannote',
  '/workspace/projects/obsidiannote': 'obsidiannote',
  'c:/obsidiannote': 'obsidiannote',
  obsidiandev: 'obsidiandev',
  '/home/developer/projects/obsidiandev': 'obsidiandev',
  '/workspace/projects/obsidiandev': 'obsidiandev',
  'c:/obsidiandev': 'obsidiandev',
  aispace: 'aispace',
  '/home/developer/projects/aispace': 'aispace',
  '/workspace/projects/aispace': 'aispace',
  'c:/godot/aispace': 'aispace',
}

export function canonicalizeDirectoryForMode(dir: string | undefined, mode: BackendMode): string | undefined {
  if (!dir) return undefined
  const normalized = dir.replace(/\\/g, '/').replace(/\/+$/, '').trim()
  if (!normalized || normalized === '/') return undefined

  const lower = normalized.toLowerCase()
  const key = INPUT_TO_CANONICAL_KEY[lower]
  if (key) {
    return mode === 'windows' ? CANONICAL_WINDOWS_ROOTS[key] : JAIL_PROJECT_ROOTS[key]
  }

  throw new Error(
    `directory must be one of the 4 project roots (APISpace, ObsidianNote, ObsidianDev, AISpace); got ${dir}`,
  )
}

export function shouldAutoFallbackToLinux(serverMode: BackendMode, sessionTabFlag: string | null): boolean {
  return serverMode === 'windows' && sessionTabFlag !== '1'
}

export function resolveInitialPickMode(chosenFlag: string | null): BackendMode | null {
  if (chosenFlag === 'linux' || chosenFlag === 'windows') {
    return chosenFlag
  }
  return null
}

export function applyBackendModeTheme(mode: BackendMode, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): void {
  if (!doc) return
  const isWin = mode === 'windows'
  const svgHref = isWin ? '/favicon-win.svg?v=1' : '/favicon.svg?v=4'
  const iconLinks = doc.querySelectorAll('link[rel="icon"]')
  iconLinks.forEach((link) => {
    const el = link as HTMLLinkElement
    if (el.type === 'image/svg+xml' || el.getAttribute('href')?.includes('favicon.svg') || el.getAttribute('href')?.includes('favicon-win.svg')) {
      el.setAttribute('href', svgHref)
    } else if (el.type === 'image/x-icon' || el.getAttribute('href')?.includes('favicon.ico')) {
      el.setAttribute('href', svgHref)
      el.setAttribute('type', 'image/svg+xml')
    }
  })

  doc.title = isWin ? '[WIN] OpenCode Companion' : 'OpenCode Web Companion'
}
