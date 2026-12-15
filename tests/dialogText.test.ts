/**
 * v2.0 (T-0027) — noms des filtres des dialogues de fichier, traduits dans la langue du
 * processus principal (src/main/locale.ts) au lieu d'être restés en français.
 *
 *  1. la table DIALOG_FILTER_NAMES a les mêmes entrées dans les 3 langues, aucune vide ;
 *  2. le français est identique, au caractère près, aux textes qui étaient écrits en dur
 *     dans ipc.ts (recopiés ici AVANT la modification) ;
 *  3. les extensions ne changent pas, quelle que soit la langue ;
 *  4. garde sur le source de ipc.ts : plus aucun nom de filtre français en dur ;
 *  5. le VRAI ipc.ts (Electron simulé, dialogues annulés : rien n'est écrit ni lu) passe au
 *     dialogue le nom de la langue COURANTE, y compris après un changement de langue.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DIALOG_FILTER_NAMES,
  orgProfileFilters,
  pngFilters,
  traceFilters
} from '../src/main/dialogText'
import { mainLocale, setMainLocale } from '../src/main/locale'
import type { WindowLang } from '../src/main/windowsCore'

type Handler = (event: { sender: unknown }, payload?: unknown) => Promise<unknown>
type DialogOptions = { filters?: Array<{ name: string; extensions: string[] }> }

const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => Promise<unknown>>(),
  opened: [] as DialogOptions[],
  saved: [] as DialogOptions[]
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '9.9.9', getPath: () => '', on: () => undefined },
  BrowserWindow: { fromWebContents: () => null },
  clipboard: {},
  nativeImage: {},
  shell: {},
  dialog: {
    // Dialogues annulés : le gestionnaire rend { canceled } / { saved: false } sans toucher au disque.
    showOpenDialog: async (options: DialogOptions) => {
      h.opened.push(options)
      return { canceled: true, filePaths: [] }
    },
    showSaveDialog: async (options: DialogOptions) => {
      h.saved.push(options)
      return { canceled: true, filePath: undefined }
    }
  },
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      h.handlers.set(channel, fn)
    },
    on: () => undefined
  }
}))

const LANGS: WindowLang[] = ['fr', 'en', 'pl']

// Textes français d'AVANT T-0027, écrits en dur dans ipc.ts.
const OLD_FR = {
  board: 'Tableau COSINT',
  png: 'Image PNG',
  orgProfile: "Profil d'organisation COSINT"
}

describe('table des noms de filtre', () => {
  it('a les mêmes entrées, non vides, dans les trois langues', () => {
    const keys = Object.keys(DIALOG_FILTER_NAMES.fr).sort()
    for (const lang of LANGS) {
      expect(Object.keys(DIALOG_FILTER_NAMES[lang]).sort()).toEqual(keys)
      for (const value of Object.values(DIALOG_FILTER_NAMES[lang])) {
        expect(value.trim().length).toBeGreaterThan(0)
      }
    }
  })

  it('le français est identique au texte qui était écrit en dur', () => {
    expect(DIALOG_FILTER_NAMES.fr).toEqual(OLD_FR)
  })

  it("l'anglais et le polonais ne sont plus du français", () => {
    for (const lang of ['en', 'pl'] as const) {
      expect(DIALOG_FILTER_NAMES[lang].board).not.toBe(OLD_FR.board)
      expect(DIALOG_FILTER_NAMES[lang].png).not.toBe(OLD_FR.png)
      expect(DIALOG_FILTER_NAMES[lang].orgProfile).not.toBe(OLD_FR.orgProfile)
    }
  })
})

describe('filtres', () => {
  it('gardent les mêmes extensions dans toutes les langues', () => {
    for (const lang of LANGS) {
      expect(traceFilters(lang).map((f) => f.extensions)).toEqual([['trace'], ['json']])
      expect(pngFilters(lang).map((f) => f.extensions)).toEqual([['png']])
      expect(orgProfileFilters(lang).map((f) => f.extensions)).toEqual([['cosint-org', 'json']])
    }
  })

  it('JSON reste « JSON » dans toutes les langues', () => {
    for (const lang of LANGS) expect(traceFilters(lang)[1].name).toBe('JSON')
  })

  it('rendent le même résultat que le texte français écrit en dur', () => {
    expect(traceFilters('fr')).toEqual([
      { name: 'Tableau COSINT', extensions: ['trace'] },
      { name: 'JSON', extensions: ['json'] }
    ])
    expect(pngFilters('fr')).toEqual([{ name: 'Image PNG', extensions: ['png'] }])
    expect(orgProfileFilters('fr')).toEqual([
      { name: "Profil d'organisation COSINT", extensions: ['cosint-org', 'json'] }
    ])
  })
})

describe('source de ipc.ts', () => {
  const source = readFileSync(resolve(__dirname, '../src/main/ipc.ts'), 'utf8')

  it('ne contient plus de nom de filtre français en dur', () => {
    expect(source).not.toContain('Tableau COSINT')
    expect(source).not.toContain('Image PNG')
    expect(source).not.toContain("Profil d'organisation")
  })

  it('lit la langue à chaque ouverture de dialogue, pas au chargement', () => {
    expect(source).not.toMatch(/const (TRACE|PNG|ORG_PROFILE)_FILTERS/)
    expect(source).toContain('traceFilters(mainLocale())')
    expect(source).toContain('pngFilters(mainLocale())')
    expect(source).toContain('orgProfileFilters(mainLocale())')
  })
})

describe('ipc.ts réel', () => {
  const before = mainLocale()
  afterEach(() => {
    setMainLocale(before)
    h.opened.length = 0
    h.saved.length = 0
  })

  async function setup(): Promise<void> {
    if (h.handlers.size === 0) {
      const { setupIpc } = await import('../src/main/ipc')
      setupIpc()
    }
  }

  async function call(channel: string, payload?: unknown): Promise<unknown> {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`gestionnaire absent : ${channel}`)
    return fn({ sender: {} }, payload)
  }

  it.each(LANGS)('passe aux dialogues les noms de la langue « %s »', async (lang) => {
    await setup()
    setMainLocale(lang)
    const names = DIALOG_FILTER_NAMES[lang]

    await call('file:open-trace')
    await call('file:save-trace', { defaultName: 'tableau.trace', json: '{}' })
    await call('file:save-png', { defaultName: 'image.png', dataUrl: 'data:image/png;base64,AAAA' })
    await call('file:open-org-profile')
    await call('file:save-org-profile', { defaultName: 'org.cosint-org', json: '{}' })

    const firstNames = [...h.opened, ...h.saved].map((o) => o.filters?.[0]?.name)
    expect(h.opened).toHaveLength(2)
    expect(h.saved).toHaveLength(3)
    expect(h.opened[0].filters?.[0]?.name).toBe(names.board)
    expect(h.opened[1].filters?.[0]?.name).toBe(names.orgProfile)
    expect(h.saved[0].filters?.[0]?.name).toBe(names.board)
    expect(h.saved[1].filters?.[0]?.name).toBe(names.png)
    expect(h.saved[2].filters?.[0]?.name).toBe(names.orgProfile)
    expect(firstNames.every((n) => typeof n === 'string' && n.length > 0)).toBe(true)
  })

  it('suit un changement de langue sans redémarrage', async () => {
    await setup()
    setMainLocale('fr')
    await call('file:open-trace')
    setMainLocale('en')
    await call('file:open-trace')
    expect(h.opened.map((o) => o.filters?.[0]?.name)).toEqual([
      DIALOG_FILTER_NAMES.fr.board,
      DIALOG_FILTER_NAMES.en.board
    ])
  })
})
