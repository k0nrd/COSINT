/**
 * v2.0 (T-0009, lot B) — la langue de l'interface est transmise au processus principal
 * (menu natif, journal de préparation de Python) : tout de suite, puis à chaque changement
 * de langue seulement ; un envoi qui échoue ne casse jamais l'interface.
 *
 * Logique pure (faux store, faux envoi) ; branchement réel sur les VRAIS réglages avec une
 * façade localStorage ; accord du pont (preload, types, main.tsx) vérifié sur le texte.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachMainLocaleSync, type LanguageStore } from '@/store/mainLocaleSync'
import type { Locale } from '@/i18n'

interface FakeState {
  language: Locale
  theme: 'dark' | 'light'
}

/** Faux store : l'état, les abonnés, et un `set` qui les notifie (comme zustand). */
function fakeStore(language: Locale = 'fr', ignoreUnsubscribe = false) {
  let state: FakeState = { language, theme: 'dark' }
  const listeners = new Set<() => void>()
  const store: LanguageStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        if (!ignoreUnsubscribe) listeners.delete(listener)
      }
    }
  }
  return {
    store,
    listeners,
    set(patch: Partial<FakeState>): void {
      state = { ...state, ...patch }
      for (const listener of [...listeners]) listener()
    }
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('attachMainLocaleSync — logique pure', () => {
  it('envoie une fois la langue de départ, avant tout changement', () => {
    const { store, listeners } = fakeStore('en')
    const send = vi.fn()
    attachMainLocaleSync(store, send)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('en')
    expect(listeners.size).toBe(1)
  })

  it('un changement de langue est envoyé ; un autre réglage ou la même langue ne le sont pas', () => {
    const fake = fakeStore('fr')
    const send = vi.fn()
    attachMainLocaleSync(fake.store, send)
    send.mockClear()

    fake.set({ theme: 'light' })
    expect(send).not.toHaveBeenCalled()

    fake.set({ language: 'pl' })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenLastCalledWith('pl')

    fake.set({ language: 'pl', theme: 'dark' })
    expect(send).toHaveBeenCalledTimes(1)

    fake.set({ language: 'fr' })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith('fr')
  })

  it('un envoi qui lève est avalé, et le suivant part quand même', () => {
    const fake = fakeStore('fr')
    const send = vi.fn(() => {
      throw new Error('pont indisponible')
    })
    expect(() => attachMainLocaleSync(fake.store, send)).not.toThrow()
    expect(() => fake.set({ language: 'en' })).not.toThrow()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('un envoi dont la promesse est rejetée est avalé (aucun rejet non géré)', async () => {
    const fake = fakeStore('fr')
    const send = vi.fn(() => Promise.reject(new Error('processus principal injoignable')))
    expect(() => attachMainLocaleSync(fake.store, send)).not.toThrow()
    fake.set({ language: 'pl' })
    await flush()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('un envoi qui rend une valeur quelconque (faux, objet) ne gêne pas', async () => {
    const fake = fakeStore('fr')
    const send = vi.fn().mockResolvedValueOnce(false).mockReturnValueOnce({ then: undefined })
    attachMainLocaleSync(fake.store, send)
    fake.set({ language: 'en' })
    await flush()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('après le désabonnement, plus rien n’est envoyé', () => {
    const fake = fakeStore('fr')
    const send = vi.fn()
    const detach = attachMainLocaleSync(fake.store, send)
    detach()
    expect(fake.listeners.size).toBe(0)
    send.mockClear()
    fake.set({ language: 'en' })
    expect(send).not.toHaveBeenCalled()
  })

  it('même si le store ignore le désabonnement, rien n’est envoyé après', () => {
    const fake = fakeStore('fr', true)
    const send = vi.fn()
    const detach = attachMainLocaleSync(fake.store, send)
    detach()
    send.mockClear()
    fake.set({ language: 'pl' })
    expect(send).not.toHaveBeenCalled()
  })
})

describe('installMainLocaleSync — branchement sur les vrais réglages', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** Façade localStorage minimale : zustand y enregistre les réglages. */
  function storageFacade(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
    const data = new Map<string, string>()
    return {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, value)
      },
      removeItem: (key) => {
        data.delete(key)
      }
    }
  }

  async function openWindow(cosint: unknown, language = 'fr-FR') {
    vi.resetModules()
    vi.stubGlobal('window', { localStorage: storageFacade(), cosint })
    vi.stubGlobal('navigator', { language })
    const { useSettings } = await import('@/store/settings')
    const { installMainLocaleSync } = await import('@/store/mainLocaleSync')
    return { useSettings, installMainLocaleSync }
  }

  it('envoie la langue du système au départ, puis chaque changement de langue, une fois chacun', async () => {
    const setAppLocale = vi.fn((_lang: string) => Promise.resolve(true))
    const { useSettings, installMainLocaleSync } = await openWindow({ setAppLocale }, 'en-US')
    installMainLocaleSync()
    expect(setAppLocale.mock.calls).toEqual([['en']])

    useSettings.getState().setTheme('light')
    expect(setAppLocale).toHaveBeenCalledTimes(1)

    useSettings.getState().setLanguage('pl')
    useSettings.getState().setLanguage('pl')
    expect(setAppLocale.mock.calls).toEqual([['en'], ['pl']])
  })

  it('ne branche rien deux fois', async () => {
    const setAppLocale = vi.fn((_lang: string) => Promise.resolve(true))
    const { useSettings, installMainLocaleSync } = await openWindow({ setAppLocale })
    installMainLocaleSync()
    installMainLocaleSync()
    useSettings.getState().setLanguage('en')
    expect(setAppLocale.mock.calls).toEqual([['fr'], ['en']])
  })

  it('un pont dont l’envoi échoue ne fait rien lever', async () => {
    const setAppLocale = vi.fn((_lang: string) => Promise.reject(new Error('refus')))
    const { useSettings, installMainLocaleSync } = await openWindow({ setAppLocale })
    expect(() => installMainLocaleSync()).not.toThrow()
    expect(() => useSettings.getState().setLanguage('pl')).not.toThrow()
    await flush()
    expect(setAppLocale).toHaveBeenCalledTimes(2)
  })

  it('ne fait rien sans pont, sans setAppLocale utilisable, ni sans fenêtre', async () => {
    for (const cosint of [undefined, null, {}, { setAppLocale: 'pas une fonction' }]) {
      const { useSettings, installMainLocaleSync } = await openWindow(cosint)
      expect(() => installMainLocaleSync()).not.toThrow()
      expect(() => useSettings.getState().setLanguage('en')).not.toThrow()
    }

    vi.resetModules()
    vi.unstubAllGlobals()
    const { installMainLocaleSync } = await import('@/store/mainLocaleSync')
    expect(typeof window).toBe('undefined')
    expect(() => installMainLocaleSync()).not.toThrow()
  })

  it('un appel resté sans pont n’empêche pas un branchement ultérieur', async () => {
    const { useSettings, installMainLocaleSync } = await openWindow(undefined)
    installMainLocaleSync()
    const setAppLocale = vi.fn((_lang: string) => Promise.resolve(true))
    ;(window as unknown as { cosint: unknown }).cosint = { setAppLocale }
    installMainLocaleSync()
    useSettings.getState().setLanguage('en')
    expect(setAppLocale.mock.calls).toEqual([['fr'], ['en']])
  })
})

describe('pont : preload, types et main.tsx d’accord (lecture des sources)', () => {
  const source = (path: string): string =>
    readFileSync(join(__dirname, '..', path), 'utf8').replace(/\r\n/g, '\n')
  const preload = source('src/preload/index.ts')
  const preloadTypes = source('src/preload/index.d.ts')
  const main = source('src/renderer/src/main.tsx')

  it('preload : setAppLocale invoque le canal app:set-locale avec une langue à trois valeurs', () => {
    expect(preload).toMatch(/setAppLocale: \(lang: NativeLang\): Promise<boolean> =>\s*ipcRenderer\.invoke\('app:set-locale', lang\)/)
    expect(preload).toContain("type NativeLang = 'fr' | 'en' | 'pl'")
  })

  it('types : la même méthode, avec la même signature', () => {
    expect(preloadTypes).toContain("setAppLocale: (lang: 'fr' | 'en' | 'pl') => Promise<boolean>")
  })

  it('les ajouts voisins du lot L4 sont toujours là (logRendererError, setArrangeMenuAllowed)', () => {
    for (const text of [preload, preloadTypes]) {
      expect(text).toContain('logRendererError')
      expect(text).toContain('setArrangeMenuAllowed')
    }
  })

  it('main.tsx : branché juste après installCrossWindowSync(), sous le filet de la racine inchangé', () => {
    expect(main).toContain("import { installMainLocaleSync } from './store/mainLocaleSync'")
    const cross = main.indexOf('installCrossWindowSync()\n')
    const locale = main.indexOf('installMainLocaleSync()\n')
    expect(cross).toBeGreaterThan(-1)
    expect(locale).toBeGreaterThan(cross)
    expect(locale).toBeLessThan(main.indexOf('ReactDOM.createRoot'))
    expect(main).toContain('<ErrorBoundary scope="root">')
  })
})
