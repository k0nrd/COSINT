/**
 * v2.0 (T-0017) — tutoriel enregistré en version 2 (store/tutorial.ts) : le parcours a de
 * nouvelles étapes, donc pour qui vient de la 1.x la pastille « Tutoriel » de l'accueil revient
 * (`seen` repart à false). Rien ne s'ouvre seul pour autant : ni présentation, ni parcours.
 *
 * Chaque cas charge un store neuf (vi.resetModules) sur un stockage à lui.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const KEY = 'cosint:tutorial'

function memoryStorage(data: Map<string, string>): Storage {
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    }
  }
}

async function loadTutorial(data: Map<string, string>): Promise<typeof import('@/store/tutorial').useTutorial> {
  vi.resetModules()
  vi.stubGlobal('window', { localStorage: memoryStorage(data) })
  const { useTutorial } = await import('@/store/tutorial')
  return useTutorial
}

const stored = (data: Map<string, string>): unknown => {
  const raw = data.get(KEY)
  return raw === undefined ? null : JSON.parse(raw)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('tutoriel — version 2', () => {
  it('venu de la 1.x (version 1, déjà vu) : la pastille revient, rien ne s’ouvre seul', async () => {
    const data = new Map([[KEY, JSON.stringify({ state: { seen: true }, version: 1 })]])
    const useTutorial = await loadTutorial(data)
    expect(useTutorial.getState()).toMatchObject({ seen: false, introOpen: false, active: false, step: 0 })
    // La migration est enregistrée tout de suite, en version 2.
    expect(stored(data)).toEqual({ state: { seen: false }, version: 2 })
  })

  it('déjà en version 2 : « déjà vu » est gardé', async () => {
    const data = new Map([[KEY, JSON.stringify({ state: { seen: true }, version: 2 })]])
    const useTutorial = await loadTutorial(data)
    expect(useTutorial.getState()).toMatchObject({ seen: true, introOpen: false, active: false })
  })

  it('version plus récente (retour en arrière) : garde ce qui se lit, sinon « pas vu »', async () => {
    const newer = new Map([[KEY, JSON.stringify({ state: { seen: true }, version: 3 })]])
    expect((await loadTutorial(newer)).getState().seen).toBe(true)
    const odd = new Map([[KEY, JSON.stringify({ state: { seen: 'yes' }, version: 3 })]])
    expect((await loadTutorial(odd)).getState().seen).toBe(false)
    const broken = new Map([[KEY, JSON.stringify({ state: null, version: 1 })]])
    expect((await loadTutorial(broken)).getState().seen).toBe(false)
  })

  it('enregistrement sans numéro : pas migré par zustand, repris tel quel (cas absent en 1.x)', async () => {
    // Fixe ce que dit le commentaire de `migrate` (OUV-5) : zustand n'appelle `migrate` que pour
    // une version numérique. La 1.x écrivait toujours `version: 1` ; ce cas ne se rencontre pas.
    const data = new Map([[KEY, JSON.stringify({ state: { seen: true } })]])
    expect((await loadTutorial(data)).getState().seen).toBe(true)
  })

  it('nouvelle installation : pas vu, rien d’écrit ; le parcours terminé s’enregistre en version 2', async () => {
    const data = new Map<string, string>()
    const useTutorial = await loadTutorial(data)
    expect(useTutorial.getState()).toMatchObject({ seen: false, introOpen: false, active: false })
    expect(stored(data)).toBeNull()
    useTutorial.getState().closeIntro()
    expect(stored(data)).toEqual({ state: { seen: true }, version: 2 })
    // Au redémarrage, la pastille ne revient plus.
    expect((await loadTutorial(data)).getState().seen).toBe(true)
  })
})
