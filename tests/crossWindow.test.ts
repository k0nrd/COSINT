/**
 * v2.0 — plusieurs fenêtres, un seul localStorage (store/crossWindow) : une fenêtre
 * relit ce qu'une autre enregistre et ne l'écrase jamais par une copie périmée.
 *
 * Deux « fenêtres » sont simulées fidèlement : deux instances des VRAIS stores
 * (store/settings, store/boards — vi.resetModules) sur un stockage commun, chacune avec
 * sa propre façade ; comme dans un navigateur, l'événement `storage` n'est émis que
 * dans l'AUTRE fenêtre, et seulement si la valeur a changé.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  attachStorageSync,
  handleSharedChanged,
  keepUnchangedReferences,
  sameJson,
  type PersistedStore,
  type SharedRefreshTargets,
  type StorageSyncEnv
} from '@/store/crossWindow'
import type { BoardRegistryEntry, UserProfile } from '@/types'

/** Stockage commun à toutes les fenêtres + une façade (localStorage) par fenêtre. */
class SharedStorage {
  readonly data = new Map<string, string>()
  readonly facades: WindowFacade[] = []
  /** false : les événements `storage` sont perdus (pour éprouver le filet de sécurité). */
  deliverEvents = true
  writes = 0

  facade(): WindowFacade {
    const facade = new WindowFacade(this)
    this.facades.push(facade)
    return facade
  }
}

class WindowFacade {
  readonly storageListeners = new Set<(key: string | null) => void>()
  readonly wakeListeners = new Set<() => void>()

  constructor(private readonly shared: SharedStorage) {}

  getItem(key: string): string | null {
    return this.shared.data.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    const previous = this.shared.data.get(key)
    this.shared.data.set(key, value)
    this.shared.writes++
    if (previous === value || !this.shared.deliverEvents) return
    for (const other of this.shared.facades) {
      if (other === this) continue
      for (const listener of [...other.storageListeners]) listener(key)
    }
  }

  removeItem(key: string): void {
    this.shared.data.delete(key)
  }

  /** L'utilisateur revient sur cette fenêtre. */
  wake(): void {
    for (const listener of [...this.wakeListeners]) listener()
  }

  env(): StorageSyncEnv {
    return {
      getItem: (key) => this.getItem(key),
      onStorage: (listener) => {
        this.storageListeners.add(listener)
        return () => this.storageListeners.delete(listener)
      },
      onWake: (listener) => {
        this.wakeListeners.add(listener)
        return () => this.wakeListeners.delete(listener)
      },
      defer: (task) => queueMicrotask(task)
    }
  }
}

interface AppWindow {
  facade: WindowFacade
  settings: typeof import('@/store/settings').useSettings
  boards: typeof import('@/store/boards').useBoards
  detach: () => void
}

/** Ouvre une « fenêtre » : nouvelles instances des stores réels, branchées ou non. */
async function openWindow(shared: SharedStorage, sync = true): Promise<AppWindow> {
  const facade = shared.facade()
  vi.resetModules()
  // zustand saisit `window.localStorage` à la création du store : la façade de CETTE fenêtre.
  vi.stubGlobal('window', { localStorage: facade })
  vi.stubGlobal('navigator', { language: 'fr-FR' })
  const { useSettings } = await import('@/store/settings')
  const { useBoards } = await import('@/store/boards')
  const detach = sync
    ? attachStorageSync([useSettings, useBoards] as unknown as PersistedStore[], facade.env())
    : () => undefined
  return { facade, settings: useSettings, boards: useBoards, detach }
}

function board(boardId: string, title: string): BoardRegistryEntry {
  return { boardId, shareCode: null, title, createdAt: 1, lastOpenedAt: 1, role: 'admin' }
}

const ANA: UserProfile = {
  userId: 'user-1',
  pseudo: 'Ana',
  colorHex: '#3b82f6',
  avatarType: 'initials',
  avatarValue: '',
  role: '',
  status: 'available'
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sameJson / keepUnchangedReferences', () => {
  it('compare la structure, pas les références', () => {
    expect(sameJson({ a: [1, { b: 'x' }], c: null }, { a: [1, { b: 'x' }], c: null })).toBe(true)
    expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(sameJson([1, 2], [2, 1])).toBe(false)
    expect(sameJson({ a: 1 }, [1])).toBe(false)
    expect(sameJson(null, {})).toBe(false)
    expect(sameJson('1', 1)).toBe(false)
  })

  it('rend leur référence aux champs dont le contenu n’a pas changé', () => {
    const profile = { userId: 'u', pseudo: 'Ana' }
    const presets = [{ id: 'p1' }]
    const setTheme = (): void => undefined
    const current = { profile, presets, theme: 'dark', setTheme }
    const next = { profile: { userId: 'u', pseudo: 'Ana' }, presets: [{ id: 'p1' }, { id: 'p2' }], theme: 'light', setTheme }
    const merged = keepUnchangedReferences(next, current)
    expect(merged.profile).toBe(profile)
    expect(merged.presets).not.toBe(presets)
    expect(merged.presets).toHaveLength(2)
    expect(merged.theme).toBe('light')
    expect(merged.setTheme).toBe(setTheme)
  })
})

describe('sans synchronisation : le défaut constaté à l’audit', () => {
  it('la copie périmée d’une fenêtre écrase le tableau créé dans l’autre', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared, false)
    const b = await openWindow(shared, false)
    b.boards.getState().upsert(board('local-1', 'Ancien'))
    // A a chargé le registre AVANT : elle ne connaît pas le tableau de B…
    a.boards.getState().upsert(board('local-2', 'Créé dans A'))
    // …et vient de l'effacer du stockage commun.
    const c = await openWindow(shared, false)
    expect(c.boards.getState().boards.map((x) => x.boardId)).toEqual(['local-2'])
  })
})

describe('attachStorageSync — deux fenêtres, vrais stores', () => {
  it('un tableau créé dans une fenêtre apparaît dans l’autre et n’est plus écrasé', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    a.boards.getState().upsert(board('local-1', 'Enquête A'))
    expect(b.boards.getState().boards.map((x) => x.boardId)).toEqual(['local-1'])
    // B modifie le registre à son tour (retour à l'accueil → touch) : A garde tout.
    b.boards.getState().upsert(board('local-2', 'Enquête B'))
    b.boards.getState().touch('local-1', { title: 'Enquête A (renommée)' })
    const fromA = a.boards.getState().boards
    expect(fromA.map((x) => x.boardId).sort()).toEqual(['local-1', 'local-2'])
    expect(fromA.find((x) => x.boardId === 'local-1')?.title).toBe('Enquête A (renommée)')
    // Une troisième fenêtre, ouverte ensuite, lit le même registre complet.
    const c = await openWindow(shared)
    expect(c.boards.getState().boards).toHaveLength(2)
  })

  it('un réglage changé dans une fenêtre n’est pas annulé par l’écriture d’une autre', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    a.settings.getState().setNetworkMode('local')
    a.settings.getState().setProfile(ANA)
    expect(b.settings.getState().networkMode).toBe('local')
    expect(b.settings.getState().profile?.pseudo).toBe('Ana')
    // B écrit un AUTRE champ : le mode 100 % local et le profil de A restent en place.
    b.settings.getState().setTheme('light')
    b.settings.getState().pushColor('#112233')
    const stored = JSON.parse(shared.data.get('cosint:settings') ?? '{}') as {
      state: { networkMode: string; theme: string; profile: { pseudo: string }; colorHistory: string[] }
    }
    expect(stored.state.networkMode).toBe('local')
    expect(stored.state.theme).toBe('light')
    expect(stored.state.profile.pseudo).toBe('Ana')
    expect(stored.state.colorHistory).toEqual(['#112233'])
    expect(a.settings.getState().theme).toBe('light')
    expect(a.settings.getState().networkMode).toBe('local')
  })

  it('relire ne réécrit rien (aucun aller-retour entre fenêtres)', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    void b
    const before = shared.writes
    a.settings.getState().setTheme('light')
    await flush()
    expect(shared.writes).toBe(before + 1)
  })

  it('les champs inchangés gardent leur référence dans la fenêtre qui relit', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    a.settings.getState().setProfile(ANA)
    a.settings.getState().pushColor('#aabbcc')
    const b = await openWindow(shared)
    const profile = b.settings.getState().profile
    const colors = b.settings.getState().colorHistory
    const setTheme = b.settings.getState().setTheme
    let notified = 0
    b.settings.subscribe(() => notified++)
    a.settings.getState().setToolbarPosition('top')
    expect(notified).toBe(1)
    expect(b.settings.getState().toolbarPosition).toBe('top')
    expect(b.settings.getState().profile).toBe(profile)
    expect(b.settings.getState().colorHistory).toBe(colors)
    expect(b.settings.getState().setTheme).toBe(setTheme)
    // Champ réellement changé : nouvelle valeur, nouvelle référence.
    a.settings.getState().pushColor('#000000')
    expect(b.settings.getState().colorHistory).toEqual(['#000000', '#aabbcc'])
    expect(b.settings.getState().profile).toBe(profile)
  })

  it('les préréglages de lien relus restent nettoyés (fusion d’origine conservée)', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    // Une autre fenêtre (ou une ancienne version) enregistre une valeur malformée.
    const raw = JSON.parse(JSON.stringify({ state: { ...a.settings.getState(), linkPresets: 'pas-une-liste', disabledModules: [42, 'rdap_ip'] }, version: 10 })) as unknown
    a.facade.setItem('cosint:settings', JSON.stringify(raw))
    expect(b.settings.getState().linkPresets).toEqual([])
    expect(b.settings.getState().disabledModules).toEqual(['rdap_ip'])
  })

  it('filet de sécurité : événement perdu, la fenêtre relit en redevenant active', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    shared.deliverEvents = false
    a.boards.getState().upsert(board('local-1', 'Sans événement'))
    expect(b.boards.getState().boards).toEqual([])
    b.facade.wake()
    expect(b.boards.getState().boards.map((x) => x.boardId)).toEqual(['local-1'])
    // B peut alors écrire sans rien perdre.
    b.boards.getState().upsert(board('local-2', 'Après réveil'))
    const stored = JSON.parse(shared.data.get('cosint:boards') ?? '{}') as { state: { boards: BoardRegistryEntry[] } }
    expect(stored.state.boards.map((x) => x.boardId).sort()).toEqual(['local-1', 'local-2'])
  })

  it('revenir sur une fenêtre à jour ne relit rien', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    a.boards.getState().upsert(board('local-1', 'Un'))
    await flush()
    let notified = 0
    a.boards.subscribe(() => notified++)
    a.facade.wake()
    a.facade.wake()
    expect(notified).toBe(0)
  })

  it('stockage vidé ou illisible : l’état en mémoire est conservé, sans exception', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    a.settings.getState().setTheme('light')
    expect(b.settings.getState().theme).toBe('light')
    a.facade.setItem('cosint:settings', '{pas du json')
    expect(b.settings.getState().theme).toBe('light')
    shared.data.delete('cosint:settings')
    for (const listener of [...b.facade.storageListeners]) listener(null)
    expect(b.settings.getState().theme).toBe('light')
  })

  it('le désabonnement coupe la relecture', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    b.detach()
    a.settings.getState().setTheme('light')
    expect(b.settings.getState().theme).toBe('dark')
    expect(b.facade.storageListeners.size).toBe(0)
    expect(b.facade.wakeListeners.size).toBe(0)
  })
})

describe('handleSharedChanged — état commun changé par une autre fenêtre', () => {
  function targets(over: { modulesLoaded?: boolean; addonsLoaded?: boolean; marketOpen?: boolean } = {}): SharedRefreshTargets & {
    calls: string[]
  } {
    const calls: string[] = []
    return {
      calls,
      modules: {
        loaded: over.modulesLoaded ?? false,
        refresh: async (force) => void calls.push(`modules.refresh(${String(force)})`),
        refreshStatus: async () => void calls.push('modules.refreshStatus')
      },
      addons: { loaded: over.addonsLoaded ?? false, refresh: async () => void calls.push('addons.refresh') },
      market: { open: over.marketOpen ?? false, refresh: async () => void calls.push('market.refresh') }
    }
  }

  it('une fenêtre qui n’a rien chargé ne sonde rien', () => {
    const t = targets()
    for (const scope of ['env', 'modules', 'addons'] as const) handleSharedChanged(scope, t)
    expect(t.calls).toEqual([])
  })

  it('environnement : statut relu ; Market ouvert : catalogue relu', () => {
    const t = targets({ modulesLoaded: true, marketOpen: true })
    handleSharedChanged('env', t)
    expect(t.calls).toEqual(['modules.refreshStatus', 'market.refresh'])
  })

  it('modules : liste relue', () => {
    const t = targets({ modulesLoaded: true })
    handleSharedChanged('modules', t)
    expect(t.calls).toEqual(['modules.refresh(false)'])
  })

  it('add-ons : une seule relecture (celle du Market s’il est ouvert)', () => {
    const closed = targets({ addonsLoaded: true })
    handleSharedChanged('addons', closed)
    expect(closed.calls).toEqual(['addons.refresh'])
    const open = targets({ addonsLoaded: true, marketOpen: true })
    handleSharedChanged('addons', open)
    expect(open.calls).toEqual(['market.refresh'])
  })

  it('portée inconnue : ignorée', () => {
    const t = targets({ modulesLoaded: true, addonsLoaded: true, marketOpen: true })
    handleSharedChanged('autre' as unknown as 'env', t)
    expect(t.calls).toEqual([])
  })
})
