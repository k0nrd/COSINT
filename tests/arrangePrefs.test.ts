/**
 * v2.0 — rangement automatique : préférences PAR POSTE (store/arrangePrefs.ts, §1.2, §6.3-1).
 * Lues et écrites dans `localStorage` sous `cosint:arrangePrefs`, toujours protégées (stockage
 * absent, bloqué, plein, JSON invalide) ; jamais dans les réglages versionnés (`store/settings.ts`
 * reste en version 11).
 *
 * Deux préférences : la tranche des modes par date (`prefs.bucket`, entrée du moteur) et, depuis
 * T-0019, « Aperçu avant d'appliquer » (`preview`, hors moteur). Même clé, même version 1 : une
 * valeur écrite avant T-0019 (sans `preview`) se relit `preview: false`. Chaque écriture relit
 * l'objet stocké et ne change que son champ (deux fenêtres ne s'écrasent pas leurs réglages).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ARRANGE_PREFS_KEY,
  DEFAULT_ARRANGE_PREFS,
  DEFAULT_ARRANGE_PREVIEW,
  loadArrangePrefs,
  loadArrangePreview,
  sanitizeArrangePrefs,
  sanitizeArrangePreview,
  saveArrangePrefs,
  saveArrangePreview,
  useArrangePrefs
} from '@/store/arrangePrefs'

/** Stockage en mémoire (Pick<Storage, 'getItem' | 'setItem'>). */
function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial))
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => (data.has(key) ? (data.get(key) as string) : null),
    setItem: (key: string, value: string) => {
      data.set(key, String(value))
    },
    removeItem: (key: string) => {
      data.delete(key)
    }
  }
}

const throwing = {
  getItem: (): string | null => {
    throw new Error('SecurityError')
  },
  setItem: (): void => {
    throw new Error('QuotaExceededError')
  }
}

/** Remet le magasin (partagé entre les tests du fichier) dans son état par défaut. */
function resetStore(): void {
  useArrangePrefs.setState({ prefs: { bucket: 'auto' }, preview: false })
}

afterEach(() => {
  vi.unstubAllGlobals()
  resetStore()
})

describe('préférences du rangement — valeurs', () => {
  it('défaut : { bucket: "auto" } et aperçu décoché, sous la clé cosint:arrangePrefs', () => {
    expect(DEFAULT_ARRANGE_PREFS).toEqual({ bucket: 'auto' })
    expect(DEFAULT_ARRANGE_PREVIEW).toBe(false)
    expect(ARRANGE_PREFS_KEY).toBe('cosint:arrangePrefs')
  })

  it('sanitizeArrangePrefs : valeur inconnue ou mal typée → défaut, champ par champ', () => {
    expect(sanitizeArrangePrefs(null)).toEqual({ bucket: 'auto' })
    expect(sanitizeArrangePrefs(undefined)).toEqual({ bucket: 'auto' })
    expect(sanitizeArrangePrefs('week')).toEqual({ bucket: 'auto' })
    expect(sanitizeArrangePrefs(42)).toEqual({ bucket: 'auto' })
    expect(sanitizeArrangePrefs({ bucket: 'year' })).toEqual({ bucket: 'auto' })
    expect(sanitizeArrangePrefs({ bucket: 7 })).toEqual({ bucket: 'auto' })
    for (const bucket of ['auto', 'day', 'week', 'month'] as const) {
      expect(sanitizeArrangePrefs({ bucket })).toEqual({ bucket })
    }
  })

  it('anciens champs (includeUnlinked, direction), champs inconnus et preview ignorés par l’entrée du moteur', () => {
    const clean = sanitizeArrangePrefs({ v: 1, bucket: 'day', includeUnlinked: false, direction: 'lr', extra: 1, preview: true })
    expect(clean).toEqual({ bucket: 'day' })
    expect(Object.keys(clean)).toEqual(['bucket'])
  })

  it('sanitizeArrangePreview : true seulement pour le booléen true ; absent ou non booléen → false', () => {
    expect(sanitizeArrangePreview({ v: 1, bucket: 'week', preview: true })).toBe(true)
    expect(sanitizeArrangePreview({ v: 1, bucket: 'week', preview: false })).toBe(false)
    // Valeur v1 écrite avant T-0019 : pas de champ preview.
    expect(sanitizeArrangePreview({ v: 1, bucket: 'week' })).toBe(false)
    for (const value of ['true', 1, 0, null, {}, [], 'yes']) {
      expect(sanitizeArrangePreview({ v: 1, bucket: 'week', preview: value }), String(value)).toBe(false)
    }
    for (const raw of [null, undefined, 'preview', 42, true]) expect(sanitizeArrangePreview(raw)).toBe(false)
  })
})

describe('préférences du rangement — stockage', () => {
  it('loadArrangePrefs : stockage absent, qui jette, vide ou JSON invalide → défaut', () => {
    expect(loadArrangePrefs(null)).toEqual({ bucket: 'auto' })
    expect(loadArrangePrefs(throwing)).toEqual({ bucket: 'auto' })
    expect(loadArrangePrefs(memoryStorage())).toEqual({ bucket: 'auto' })
    expect(loadArrangePrefs(memoryStorage({ [ARRANGE_PREFS_KEY]: '{pas du json' }))).toEqual({ bucket: 'auto' })
    expect(loadArrangePrefs(memoryStorage({ [ARRANGE_PREFS_KEY]: '"week"' }))).toEqual({ bucket: 'auto' })
    expect(loadArrangePrefs(memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"year"}' }))).toEqual({
      bucket: 'auto'
    })
  })

  it('loadArrangePreview : stockage absent, qui jette, vide, JSON invalide ou preview non booléen → false', () => {
    expect(loadArrangePreview(null)).toBe(false)
    expect(loadArrangePreview(throwing)).toBe(false)
    expect(loadArrangePreview(memoryStorage())).toBe(false)
    expect(loadArrangePreview(memoryStorage({ [ARRANGE_PREFS_KEY]: '{pas du json' }))).toBe(false)
    expect(loadArrangePreview(memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"week","preview":"true"}' }))).toBe(
      false
    )
    expect(loadArrangePreview(memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"week","preview":1}' }))).toBe(false)
    expect(loadArrangePreview(memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"week","preview":true}' }))).toBe(true)
  })

  it('compatibilité v1 : une valeur écrite avant T-0019 garde sa tranche et se relit sans aperçu', () => {
    const storage = memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"week"}' })
    expect(loadArrangePrefs(storage)).toEqual({ bucket: 'week' })
    expect(loadArrangePreview(storage)).toBe(false)
  })

  it('saveArrangePrefs / saveArrangePreview : stockage absent ou qui jette → silence', () => {
    expect(() => saveArrangePrefs(null, { bucket: 'week' })).not.toThrow()
    expect(() => saveArrangePrefs(throwing, { bucket: 'week' })).not.toThrow()
    expect(() => saveArrangePreview(null, true)).not.toThrow()
    expect(() => saveArrangePreview(throwing, true)).not.toThrow()
  })

  it('aller-retour : écrit exactement {"v":1,"bucket":…,"preview":…} et le relit', () => {
    const storage = memoryStorage()
    saveArrangePrefs(storage, { bucket: 'week' })
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"week","preview":false}')
    expect(loadArrangePrefs(storage)).toEqual({ bucket: 'week' })
    expect(loadArrangePreview(storage)).toBe(false)
    saveArrangePreview(storage, true)
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"week","preview":true}')
    expect(loadArrangePrefs(storage)).toEqual({ bucket: 'week' })
    expect(loadArrangePreview(storage)).toBe(true)
  })

  it('chaque écriture relit le stockage et ne change que son champ (deux fenêtres ne s’écrasent pas)', () => {
    // Fenêtre A a coché l'aperçu ; fenêtre B (démarrée avant) change la tranche : l'aperçu reste.
    const storage = memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"auto","preview":true}' })
    saveArrangePrefs(storage, { bucket: 'month' })
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"month","preview":true}')
    // Et inversement : décocher l'aperçu garde la tranche écrite par l'autre fenêtre.
    saveArrangePreview(storage, false)
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"month","preview":false}')
    // Valeur stockée illisible : l'autre champ repart de son défaut.
    const broken = memoryStorage({ [ARRANGE_PREFS_KEY]: '{pas du json' })
    saveArrangePreview(broken, true)
    expect(broken.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"auto","preview":true}')
    // Champ stocké mal typé : remplacé par son défaut à la réécriture.
    const odd = memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"year","preview":"oui","extra":1}' })
    saveArrangePreview(odd, true)
    expect(odd.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"auto","preview":true}')
  })

  it('une valeur mal typée n’est jamais écrite telle quelle', () => {
    const storage = memoryStorage()
    saveArrangePrefs(storage, { bucket: 'year' } as never)
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"auto","preview":false}')
    saveArrangePreview(storage, 'oui' as never)
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"auto","preview":false}')
  })

  it('le magasin enregistre la tranche choisie (localStorage du poste) sans toucher l’aperçu', () => {
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    useArrangePrefs.getState().setPrefs({ bucket: 'month' })
    expect(useArrangePrefs.getState().prefs).toEqual({ bucket: 'month' })
    expect(useArrangePrefs.getState().preview).toBe(false)
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"month","preview":false}')
    // Valeur invalide : rien ne change.
    useArrangePrefs.getState().setPrefs({ bucket: 'year' } as never)
    expect(useArrangePrefs.getState().prefs).toEqual({ bucket: 'month' })
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"month","preview":false}')
    useArrangePrefs.getState().setPrefs({ bucket: 'auto' })
    expect(useArrangePrefs.getState().prefs).toEqual({ bucket: 'auto' })
    // Un correctif sans tranche (ex. { preview }) n'est pas lu par setPrefs.
    useArrangePrefs.getState().setPrefs({ preview: true } as never)
    expect(useArrangePrefs.getState().preview).toBe(false)
    expect(useArrangePrefs.getState().prefs).toEqual({ bucket: 'auto' })
  })

  it('setPreview : coche et décoche l’aperçu, écrit sans toucher la tranche ; valeur non booléenne ignorée', () => {
    const storage = memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"week"}' })
    vi.stubGlobal('localStorage', storage)
    useArrangePrefs.setState({ prefs: { bucket: 'week' }, preview: false })
    useArrangePrefs.getState().setPreview(true)
    expect(useArrangePrefs.getState().preview).toBe(true)
    expect(useArrangePrefs.getState().prefs).toEqual({ bucket: 'week' })
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"week","preview":true}')
    // Non booléen : ignoré, rien n'est écrit.
    useArrangePrefs.getState().setPreview('false' as never)
    expect(useArrangePrefs.getState().preview).toBe(true)
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"week","preview":true}')
    // Une autre fenêtre change la tranche dans le stockage ; décocher ici la garde.
    storage.setItem(ARRANGE_PREFS_KEY, '{"v":1,"bucket":"day","preview":true}')
    useArrangePrefs.getState().setPreview(false)
    expect(useArrangePrefs.getState().preview).toBe(false)
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"day","preview":false}')
    // La tranche de CETTE fenêtre ne change pas pour autant (pas de synchronisation).
    expect(useArrangePrefs.getState().prefs).toEqual({ bucket: 'week' })
  })

  it('setPrefs garde l’aperçu écrit par une autre fenêtre', () => {
    const storage = memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"auto","preview":true}' })
    vi.stubGlobal('localStorage', storage)
    useArrangePrefs.getState().setPrefs({ bucket: 'day' })
    expect(storage.getItem(ARRANGE_PREFS_KEY)).toBe('{"v":1,"bucket":"day","preview":true}')
    expect(useArrangePrefs.getState().preview).toBe(false)
  })

  it('les réglages versionnés ne changent pas : store/settings.ts reste en version 11', () => {
    const source = readFileSync(resolve(__dirname, '..', 'src/renderer/src/store/settings.ts'), 'utf8')
    expect(source).toMatch(/version:\s*11\b/)
    expect(source).not.toContain('arrangePrefs')
  })
})

/**
 * Lecture AU DÉMARRAGE : le magasin lit `prefs` et `preview` une seule fois, à sa création. Le
 * magasin importé en tête de fichier est créé sous Node sans `localStorage` (valeurs par défaut) ;
 * ces tests en créent un neuf (module réimporté) sur un stockage donné, comme une fenêtre qui
 * démarre. Sans eux, une case cochée qui se décocherait à chaque redémarrage passerait inaperçue.
 */
describe('préférences du rangement — lecture au démarrage du magasin', () => {
  async function freshStore(storage: Storage | undefined): Promise<typeof useArrangePrefs> {
    vi.resetModules()
    vi.stubGlobal('localStorage', storage)
    const { useArrangePrefs: fresh } = await import('@/store/arrangePrefs')
    expect(fresh).not.toBe(useArrangePrefs)
    return fresh
  }

  it('relit la tranche ET l’aperçu enregistrés : une case cochée reste cochée après un redémarrage', async () => {
    const fresh = await freshStore(memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"week","preview":true}' }))
    expect(fresh.getState().prefs).toEqual({ bucket: 'week' })
    expect(fresh.getState().preview).toBe(true)
  })

  it('valeur v1 écrite avant T-0019 (sans preview) : tranche gardée, aperçu décoché', async () => {
    const fresh = await freshStore(memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"week"}' }))
    expect(fresh.getState().prefs).toEqual({ bucket: 'week' })
    expect(fresh.getState().preview).toBe(false)
  })

  it('preview non booléen, JSON invalide, stockage absent ou qui jette → valeurs par défaut', async () => {
    let fresh = await freshStore(memoryStorage({ [ARRANGE_PREFS_KEY]: '{"v":1,"bucket":"month","preview":"true"}' }))
    expect(fresh.getState().prefs).toEqual({ bucket: 'month' })
    expect(fresh.getState().preview).toBe(false)
    fresh = await freshStore(memoryStorage({ [ARRANGE_PREFS_KEY]: '{pas du json' }))
    expect(fresh.getState().prefs).toEqual({ bucket: 'auto' })
    expect(fresh.getState().preview).toBe(false)
    fresh = await freshStore(undefined)
    expect(fresh.getState().prefs).toEqual({ bucket: 'auto' })
    expect(fresh.getState().preview).toBe(false)
    fresh = await freshStore(throwing as unknown as Storage)
    expect(fresh.getState().prefs).toEqual({ bucket: 'auto' })
    expect(fresh.getState().preview).toBe(false)
  })

  it('aller-retour entre deux démarrages : ce qu’une fenêtre coche, la suivante le relit', async () => {
    const storage = memoryStorage()
    const first = await freshStore(storage)
    first.getState().setPreview(true)
    first.getState().setPrefs({ bucket: 'day' })
    const second = await freshStore(storage)
    expect(second.getState().preview).toBe(true)
    expect(second.getState().prefs).toEqual({ bucket: 'day' })
    second.getState().setPreview(false)
    const third = await freshStore(storage)
    expect(third.getState().preview).toBe(false)
    expect(third.getState().prefs).toEqual({ bucket: 'day' })
  })
})
