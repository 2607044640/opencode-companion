import { useCallback, useEffect, useRef, useState } from 'react'
import {
  api,
  detectDaemonApiMode,
  setActiveBackendMode,
} from '../services/api'
import { sseManager } from '../services/sse'
import {
  applyBackendModeTheme,
  resolveInitialPickMode,
  type BackendMode,
} from '../utils/backend-mode'

const CHOSEN_MODE_SESSION_KEY = 'oc_backend_mode_chosen'
export const BACKEND_MODE_CHANGED_EVENT = 'opencode:backend-mode-changed'

function readChosenModeFlag(): BackendMode | null {
  try {
    const raw =
      typeof sessionStorage !== 'undefined'
        ? sessionStorage.getItem(CHOSEN_MODE_SESSION_KEY)
        : null
    return resolveInitialPickMode(raw)
  } catch {
    return null
  }
}

function writeChosenModeFlag(mode: BackendMode | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    if (mode) {
      sessionStorage.setItem(CHOSEN_MODE_SESSION_KEY, mode)
    } else {
      sessionStorage.removeItem(CHOSEN_MODE_SESSION_KEY)
    }
  } catch {
    // ignore storage failures
  }
}

export function useBackendMode(onAfterSwitch?: () => Promise<void> | void) {
  const initialChosen = readChosenModeFlag()
  const [mode, setMode] = useState<BackendMode>(() => initialChosen || 'linux')
  const [serverMode, setServerMode] = useState<BackendMode>('linux')
  const [windowsOnly, setWindowsOnly] = useState<boolean>(false)
  const [needsInitialPick, setNeedsInitialPick] = useState<boolean>(() => initialChosen === null)
  const [switching, setSwitching] = useState(false)
  const [pickingTarget, setPickingTarget] = useState<BackendMode | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const onAfterSwitchRef = useRef(onAfterSwitch)
  onAfterSwitchRef.current = onAfterSwitch

  const applyModeState = useCallback(async (nextMode: BackendMode, reloadData: boolean, markChosen: boolean) => {
    setActiveBackendMode(nextMode)
    applyBackendModeTheme(nextMode)
    if (markChosen) {
      writeChosenModeFlag(nextMode)
    }
    if (mountedRef.current) {
      setMode(nextMode)
      setServerMode(nextMode)
      if (markChosen) {
        setNeedsInitialPick(false)
      }
    }
    if (reloadData) {
      await detectDaemonApiMode(true).catch(() => {})
      sseManager.reconnect()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(BACKEND_MODE_CHANGED_EVENT, { detail: { mode: nextMode } })
        )
      }
      await onAfterSwitchRef.current?.()
    }
  }, [])

  const switchMode = useCallback(
    async (targetMode: BackendMode, options?: { markChosen?: boolean }) => {
      if (switching) return
      const markChosen = options?.markChosen !== false
      setSwitchError(null)
      setSwitching(true)
      setPickingTarget(targetMode)
      try {
        const res = await api.switchBackendMode(targetMode)
        await applyModeState(res.mode, true, markChosen)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (mountedRef.current) {
          setSwitchError(msg)
        }
        const current = await api.getBackendMode()
        if (current?.mode && mountedRef.current) {
          setServerMode(current.mode)
        }
      } finally {
        if (mountedRef.current) {
          setSwitching(false)
          setPickingTarget(null)
        }
      }
    },
    [switching, applyModeState],
  )

  useEffect(() => {
    mountedRef.current = true
    const chosen = readChosenModeFlag()
    applyBackendModeTheme(chosen || 'linux')

    void (async () => {
      const status = await api.getBackendMode()
      if (!mountedRef.current || !status) return
      setServerMode(status.mode)

      if (status.windowsOnly) {
        setWindowsOnly(true)
        await applyModeState('windows', true, true)
        return
      }

      if (chosen) {
        if (status.mode !== chosen) {
          await switchMode(chosen, { markChosen: true })
          return
        }
        await applyModeState(chosen, chosen === 'windows', true)
      } else {
        // Fresh app open: wait for user choice in BackendModePicker
        setNeedsInitialPick(true)
      }
    })()

    return () => {
      mountedRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return {
    mode,
    serverMode,
    windowsOnly,
    needsInitialPick,
    switching,
    pickingTarget,
    switchError,
    clearSwitchError: () => setSwitchError(null),
    pickMode: (target: BackendMode) => switchMode(target, { markChosen: true }),
    switchMode: (target: BackendMode) => switchMode(target, { markChosen: true }),
  }
}
