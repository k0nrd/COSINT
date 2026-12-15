/**
 * v2.0 (T-0017, L9) — store de l'assistant des outils de recherche (store/onboarding.ts) :
 * quand il s'ouvre, ce qui est enregistré, et la cohérence entre fenêtres.
 *
 *  1. enregistrement : `cosint:onboarding`, version 1, trois champs seulement ;
 *  2. premier lancement : ouvert UNE fois, par la fenêtre qui a créé le profil
 *     (`firstRunOwner`), `seenVersion` posé dès l'ouverture ; rien sans `markFirstRun` ;
 *  3. `firstRunPending` orphelin (fenêtre fermée avant l'ouverture) : remis à false au chargement ;
 *  4. mise à jour depuis la 1.9 (profil présent, aucun enregistrement) : rien ne s'ouvre, la
 *     carte « Nouveau en 2.0 » est montrée ;
 *  5. visiteur (`canEdit` faux) : ni assistant, ni Nouveautés ;
 *  6. `merge` / `migrate` nettoient ce qui vient du disque ; l'état éphémère n'en vient jamais ;
 *  7. fermer n'annule rien ; écran 5 et « Masquer » ;
 *  8. deux fenêtres sur un même stockage (store/crossWindow) : seule la propriétaire ouvre ;
 *  9. lecture des sources : ProfileSetup et crossWindowInstall.
 *
 * Le nettoyage de l'orphelin écrit dans le stockage dès l'import du module : chaque cas repart
 * de modules neufs (vi.resetModules) et d'un stockage à lui.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachStorageSync, type PersistedStore, type StorageSyncEnv } from '@/store/crossWindow'

const KEY = 'cosint:onboarding'

/**
 * Stockage commun à toutes les fenêtres + une façade (localStorage) par fenêtre. Comme dans un
 * navigateur, l'événement `storage` n'est émis que dans les AUTRES fenêtres, et seulement si la
 * valeur a changé. (Même principe que tests/crossWindow.test.ts, dont la classe n'est pas exportée.)
 */
class SharedStorage {
  readonly data = new Map<string, string>()
  readonly facades: WindowFacade[] = []

  facade(): WindowFacade {
    const facade = new WindowFacade(this)
    this.facades.push(facade)
    return facade
  }

  stored(): { state: Record<string, unknown>; version: number } | null {
    const raw = this.data.get(KEY)
    return raw === undefined ? null : (JSON.parse(raw) as { state: Record<string, unknown>; version: number })
  }
}

class WindowFacade {
  readonly storageListeners = new Set<(key: string | null) => void>()

  constructor(private readonly shared: SharedStorage) {}

  getItem(key: string): string | null {
    return this.shared.data.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    const previous = this.shared.data.get(key)
    this.shared.data.set(key, value)
    if (previous === value) return
    for (const other of this.shared.facades) {
      if (other === this) continue
      for (const listener of [...other.storageListeners]) listener(key)
    }
  }

  removeItem(key: string): void {
    this.shared.data.delete(key)
  }

  env(): StorageSyncEnv {
    return {
      getItem: (key) => this.getItem(key),
      onStorage: (listener) => {
        this.storageListeners.add(listener)
        return () => this.storageListeners.delete(listener)
      },
      onWake: () => () => undefined,
      defer: (task) => queueMicrotask(task)
    }
  }
}

type OnboardingModule = typeof import('@/store/onboarding')

interface AppWindow extends OnboardingModule {
  useMarket: typeof import('@/store/market').useMarket
  facade: WindowFacade
  detach: () => void
}

/** Ouvre une « fenêtre » : instances neuves des vrais stores, sur sa façade du stockage commun. */
async function openWindow(shared: SharedStorage, sync = false): Promise<AppWindow> {
  const facade = shared.facade()
  vi.resetModules()
  // zustand saisit `window.localStorage` à la création du store : la façade de CETTE fenêtre.
  vi.stubGlobal('window', { localStorage: facade })
  vi.stubGlobal('navigator', { language: 'fr-FR' })
  const onboarding = await import('@/store/onboarding')
  const { useMarket } = await import('@/store/market')
  const detach = sync
    ? attachStorageSync([onboarding.useOnboarding] as unknown as PersistedStore[], facade.env())
    : () => undefined
  return { ...onboarding, useMarket, facade, detach }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

let shared: SharedStorage

beforeEach(() => {
  shared = new SharedStorage()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('assistant — enregistrement', () => {
  it('1. valeurs par défaut ; cosint:onboarding version 1 ne garde que les trois champs', async () => {
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    expect(s).toMatchObject({
      seenVersion: 0,
      completedAt: null,
      firstRunPending: false,
      wizardOpen: false,
      step: 'welcome',
      whatsNewOpen: false,
      firstRunOwner: false,
      packsDraft: null,
      applying: false,
      lastApply: null,
      addonRun: null
    })
    expect(w.ONBOARDING_VERSION).toBe(1)
    expect(w.showNewCard(s)).toBe(true)
    expect(w.toolsPending(s)).toBe(true)
    // Rien n'est écrit tant que rien ne change.
    expect(shared.stored()).toBeNull()

    s.markFirstRun()
    w.useOnboarding.setState({ applying: true, step: 'env', whatsNewOpen: true })
    expect(shared.stored()).toEqual({
      state: { seenVersion: 0, completedAt: null, firstRunPending: true },
      version: 1
    })
  })
})

describe('assistant — premier lancement', () => {
  it('2. ouvert une seule fois par la fenêtre propriétaire ; seenVersion posé dès l’ouverture', async () => {
    const w = await openWindow(shared)
    // Sans « Enregistrer » dans ProfileSetup : jamais d'ouverture seule.
    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(false)
    expect(w.useOnboarding.getState().wizardOpen).toBe(false)

    w.useOnboarding.getState().markFirstRun()
    expect(w.useOnboarding.getState()).toMatchObject({ firstRunPending: true, firstRunOwner: true })
    // La carte reste cachée tant que l'assistant n'a pas été ouvert.
    expect(w.showNewCard(w.useOnboarding.getState())).toBe(false)
    // Propriétaire : éphémère, jamais enregistré.
    expect(shared.stored()?.state).not.toHaveProperty('firstRunOwner')

    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(true)
    // StrictMode lance l'effet deux fois : la seconde ne fait rien.
    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(false)
    const s = w.useOnboarding.getState()
    expect(s).toMatchObject({
      wizardOpen: true,
      step: 'welcome',
      firstRunOwner: false,
      firstRunPending: false,
      seenVersion: w.ONBOARDING_VERSION,
      // Ouvrir ne veut pas dire avoir choisi : la pastille reste jusqu'à l'écran 5.
      completedAt: null
    })
    expect(shared.stored()?.state).toEqual({ seenVersion: 1, completedAt: null, firstRunPending: false })
    expect(w.showNewCard(s)).toBe(false)
    expect(w.toolsPending(s)).toBe(true)

    // « Plus tard » : l'assistant ne se rouvre plus jamais seul.
    s.closeWizard()
    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(false)
    expect(w.useOnboarding.getState().wizardOpen).toBe(false)
  })

  it('2. l’ouverture du premier lancement ferme le Market et les Nouveautés', async () => {
    const w = await openWindow(shared)
    w.useOnboarding.getState().markFirstRun()
    w.useMarket.setState({ open: true })
    w.useOnboarding.setState({ whatsNewOpen: true })
    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(true)
    expect(w.useMarket.getState().open).toBe(false)
    expect(w.useOnboarding.getState()).toMatchObject({ wizardOpen: true, whatsNewOpen: false })
  })

  it('3. firstRunPending orphelin au chargement : remis à false, et la carte revient', async () => {
    shared.data.set(KEY, JSON.stringify({ state: { seenVersion: 0, completedAt: null, firstRunPending: true }, version: 1 }))
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    expect(s.firstRunPending).toBe(false)
    expect(s.firstRunOwner).toBe(false)
    expect(shared.stored()?.state.firstRunPending).toBe(false)
    expect(w.showNewCard(s)).toBe(true)
    // Une fenêtre qui démarre n'est jamais propriétaire : rien ne s'ouvre seul.
    expect(s.consumeFirstRun()).toBe(false)
    expect(w.useOnboarding.getState().wizardOpen).toBe(false)
  })

  it('4. mise à jour depuis la 1.9 (profil présent, rien d’enregistré) : rien ne s’ouvre, la carte est montrée', async () => {
    shared.data.set(
      'cosint:settings',
      JSON.stringify({ state: { profile: { userId: 'u-1', pseudo: 'Ana' }, language: 'fr' }, version: 10 })
    )
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    expect(s.consumeFirstRun()).toBe(false)
    expect(w.useOnboarding.getState().wizardOpen).toBe(false)
    expect(w.useOnboarding.getState().whatsNewOpen).toBe(false)
    expect(w.showNewCard(s)).toBe(true)
    expect(w.toolsPending(s)).toBe(true)
    // La carte ouvre l'assistant : seenVersion posé, la carte disparaît.
    expect(s.openWizard()).toBe(true)
    expect(w.showNewCard(w.useOnboarding.getState())).toBe(false)
    expect(shared.stored()?.state.seenVersion).toBe(1)
  })
})

describe('assistant — visiteur', () => {
  it('5. sans canEdit : ni assistant, ni Nouveautés, ni premier lancement ; rien n’est enregistré', async () => {
    const w = await openWindow(shared)
    w.useMarket.getState().setCanEdit(false)
    expect(w.useOnboarding.getState().openWizard()).toBe(false)
    w.useOnboarding.getState().openWhatsNew()
    expect(w.useOnboarding.getState()).toMatchObject({ wizardOpen: false, whatsNewOpen: false, seenVersion: 0 })
    expect(shared.stored()).toBeNull()

    // Premier lancement refusé : la fenêtre garde la main, rien ne s'ouvre.
    w.useOnboarding.getState().markFirstRun()
    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(false)
    expect(w.useOnboarding.getState()).toMatchObject({ wizardOpen: false, firstRunOwner: true, seenVersion: 0 })

    // Droits rendus (retour à l'accueil) : l'ouverture se fait, une fois.
    w.useMarket.getState().setCanEdit(true)
    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(true)
    expect(w.useOnboarding.getState().consumeFirstRun()).toBe(false)
  })
})

describe('assistant — nettoyage de ce qui vient du disque', () => {
  it('6. merge : valeurs abîmées remplacées, champs éphémères du disque ignorés', async () => {
    shared.data.set(
      KEY,
      JSON.stringify({
        state: {
          seenVersion: 1.5,
          completedAt: 'x',
          firstRunPending: 'yes',
          wizardOpen: true,
          whatsNewOpen: true,
          firstRunOwner: true,
          step: 'addons',
          addonRun: { ids: ['holehe'] }
        },
        version: 1
      })
    )
    const w = await openWindow(shared)
    expect(w.useOnboarding.getState()).toMatchObject({
      seenVersion: 0,
      completedAt: null,
      firstRunPending: false,
      wizardOpen: false,
      whatsNewOpen: false,
      firstRunOwner: false,
      step: 'welcome',
      addonRun: null
    })
    expect(typeof w.useOnboarding.getState().openWizard).toBe('function')
  })

  it('6. sanitizeOnboardingPersisted : table des valeurs', async () => {
    const { sanitizeOnboardingPersisted } = await openWindow(shared)
    expect(sanitizeOnboardingPersisted(null)).toEqual({ seenVersion: 0, completedAt: null, firstRunPending: false })
    expect(sanitizeOnboardingPersisted('x')).toEqual({ seenVersion: 0, completedAt: null, firstRunPending: false })
    expect(sanitizeOnboardingPersisted({ seenVersion: -3, completedAt: -1, firstRunPending: 1 })).toEqual({
      seenVersion: 0,
      completedAt: null,
      firstRunPending: false
    })
    expect(sanitizeOnboardingPersisted({ seenVersion: Number.NaN, completedAt: Number.POSITIVE_INFINITY })).toEqual({
      seenVersion: 0,
      completedAt: null,
      firstRunPending: false
    })
    // Retour depuis une version plus récente : pas de plafond.
    expect(sanitizeOnboardingPersisted({ seenVersion: 4, completedAt: 1_700_000_000_000, firstRunPending: true })).toEqual({
      seenVersion: 4,
      completedAt: 1_700_000_000_000,
      firstRunPending: true
    })
  })

  it('6. migrate : un enregistrement d’une autre version garde ce qui se lit', async () => {
    shared.data.set(
      KEY,
      JSON.stringify({ state: { seenVersion: 3, completedAt: 1_700_000_000_000, firstRunPending: 'no' }, version: 2 })
    )
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    expect(s).toMatchObject({ seenVersion: 3, completedAt: 1_700_000_000_000, firstRunPending: false })
    expect(w.showNewCard(s)).toBe(false)
    expect(w.toolsPending(s)).toBe(false)
    // Une ouverture ne fait jamais redescendre la version vue.
    expect(s.openWizard()).toBe(true)
    expect(w.useOnboarding.getState().seenVersion).toBe(3)
  })
})

describe('assistant — fermer, finir, masquer', () => {
  it('7. closeWizard n’annule rien et ne pose pas completedAt ; complete le pose', async () => {
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    expect(s.openWizard()).toBe(true)
    s.setStep('env')
    s.setStep('nowhere' as never)
    expect(w.useOnboarding.getState().step).toBe('env')
    const run = { ids: ['holehe'], current: 'holehe', results: [], stopRequested: false, finished: false, stopped: false }
    w.useOnboarding.setState({ applying: true, addonRun: run as never })
    s.closeWizard()
    expect(w.useOnboarding.getState()).toMatchObject({ wizardOpen: false, applying: true, completedAt: null })
    expect(w.useOnboarding.getState().addonRun).toBe(run)
    expect(w.toolsPending(w.useOnboarding.getState())).toBe(true)

    s.complete(1234)
    expect(w.useOnboarding.getState().completedAt).toBe(1234)
    expect(shared.stored()?.state.completedAt).toBe(1234)
    expect(w.toolsPending(w.useOnboarding.getState())).toBe(false)
    // Une date invalide prend l'heure courante.
    s.complete(Number.NaN)
    expect(w.useOnboarding.getState().completedAt).toBeGreaterThan(1234)
  })

  it('7. rouvrir : écran 1, brouillon et ancien bilan effacés ; une file d’add-ons en cours continue', async () => {
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    const running = { ids: ['holehe'], current: 'holehe', results: [], stopRequested: false, finished: false, stopped: false }
    w.useOnboarding.setState({
      step: 'done',
      packsDraft: { baseline: {}, selection: {} } as never,
      lastApply: { error: null } as never,
      addonRun: running as never
    })
    expect(s.openWizard()).toBe(true)
    expect(w.useOnboarding.getState()).toMatchObject({ step: 'welcome', packsDraft: null, lastApply: null })
    expect(w.useOnboarding.getState().addonRun).toBe(running)
    // Une file finie n'a plus cours.
    w.useOnboarding.setState({ addonRun: { ...running, current: null, finished: true } as never })
    expect(s.openWizard()).toBe(true)
    expect(w.useOnboarding.getState().addonRun).toBeNull()
  })

  it('7. « Masquer » cache la carte, ici et après redémarrage ; les Nouveautés seules ne la cachent pas', async () => {
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    s.openWhatsNew()
    expect(w.useOnboarding.getState().whatsNewOpen).toBe(true)
    expect(w.showNewCard(w.useOnboarding.getState())).toBe(true)
    s.closeWhatsNew()
    s.dismissCard()
    expect(w.showNewCard(w.useOnboarding.getState())).toBe(false)
    // « Masquer » ne vaut pas « outils choisis » : la pastille du bouton reste.
    expect(w.toolsPending(w.useOnboarding.getState())).toBe(true)
    const after = await openWindow(shared)
    expect(after.showNewCard(after.useOnboarding.getState())).toBe(false)
  })

  it('7. assistant et Nouveautés s’excluent ; chacun ferme le Market', async () => {
    const w = await openWindow(shared)
    const s = w.useOnboarding.getState()
    w.useMarket.setState({ open: true })
    s.openWhatsNew()
    expect(w.useMarket.getState().open).toBe(false)
    expect(w.useOnboarding.getState()).toMatchObject({ whatsNewOpen: true, wizardOpen: false })
    w.useMarket.setState({ open: true })
    expect(s.openWizard()).toBe(true)
    expect(w.useMarket.getState().open).toBe(false)
    expect(w.useOnboarding.getState()).toMatchObject({ whatsNewOpen: false, wizardOpen: true })
    s.openWhatsNew()
    expect(w.useOnboarding.getState()).toMatchObject({ whatsNewOpen: true, wizardOpen: false })
  })
})

describe('assistant — deux fenêtres', () => {
  it('8. seule la fenêtre qui a créé le profil ouvre l’assistant ; l’autre suit les champs enregistrés', async () => {
    const a = await openWindow(shared, true)
    const b = await openWindow(shared, true)
    expect(b.showNewCard(b.useOnboarding.getState())).toBe(true)

    // A : « Enregistrer » dans ProfileSetup.
    a.useOnboarding.getState().markFirstRun()
    await flush()
    // B voit le premier lancement en attente : sa carte se cache ; elle n'est pas propriétaire.
    expect(b.useOnboarding.getState()).toMatchObject({ firstRunPending: true, firstRunOwner: false })
    expect(b.showNewCard(b.useOnboarding.getState())).toBe(false)
    expect(b.useOnboarding.getState().consumeFirstRun()).toBe(false)
    expect(b.useOnboarding.getState().wizardOpen).toBe(false)

    // A ouvre l'assistant ; B reçoit seenVersion, mais rien ne s'ouvre chez elle.
    expect(a.useOnboarding.getState().consumeFirstRun()).toBe(true)
    await flush()
    expect(b.useOnboarding.getState()).toMatchObject({
      seenVersion: 1,
      firstRunPending: false,
      wizardOpen: false,
      whatsNewOpen: false,
      step: 'welcome'
    })
    expect(b.showNewCard(b.useOnboarding.getState())).toBe(false)

    // L'écran 5 dans A éteint la pastille partout.
    a.useOnboarding.getState().setStep('done')
    a.useOnboarding.getState().complete(5678)
    await flush()
    expect(b.useOnboarding.getState().completedAt).toBe(5678)
    expect(b.toolsPending(b.useOnboarding.getState())).toBe(false)
    expect(b.useOnboarding.getState().step).toBe('welcome')
    expect(a.useOnboarding.getState().wizardOpen).toBe(true)

    // Nouveautés ouvertes dans B : rien ne change dans A.
    b.useOnboarding.getState().openWhatsNew()
    await flush()
    expect(a.useOnboarding.getState().whatsNewOpen).toBe(false)
    expect(a.useOnboarding.getState().wizardOpen).toBe(true)
    a.detach()
    b.detach()
  })

  it('8. une fenêtre ouverte pendant l’attente nettoie l’« orphelin » : la propriétaire ouvre quand même', async () => {
    const a = await openWindow(shared, true)
    a.useOnboarding.getState().markFirstRun()
    await flush()
    // B démarre pendant que A n'a pas encore ouvert l'assistant : pour B, c'est un orphelin.
    const b = await openWindow(shared, true)
    expect(b.useOnboarding.getState().firstRunPending).toBe(false)
    await flush()
    expect(a.useOnboarding.getState()).toMatchObject({ firstRunPending: false, firstRunOwner: true })
    // A garde la main : l'assistant s'ouvre une fois, chez A seulement.
    expect(a.useOnboarding.getState().consumeFirstRun()).toBe(true)
    expect(b.useOnboarding.getState().consumeFirstRun()).toBe(false)
    await flush()
    expect(b.useOnboarding.getState()).toMatchObject({ seenVersion: 1, wizardOpen: false })
    a.detach()
    b.detach()
  })
})

describe('assistant — lecture des sources', () => {
  const source = (rel: string): string => readFileSync(resolve(__dirname, '..', rel), 'utf8')

  it('9. ProfileSetup marque le premier lancement juste avant d’enregistrer le profil', () => {
    const setup = source('src/renderer/src/components/home/ProfileSetup.tsx')
    expect(setup).toContain("import { useOnboarding } from '@/store/onboarding'")
    const mark = setup.indexOf('useOnboarding.getState().markFirstRun()')
    const save = setup.indexOf('setProfile({ ...draft, pseudo })')
    expect(mark).toBeGreaterThan(0)
    expect(save).toBeGreaterThan(mark)
    // Une seule fois, après la vérification du pseudo (aucun premier lancement sans profil).
    expect(setup.match(/markFirstRun\(\)/g)).toHaveLength(1)
    expect(mark).toBeGreaterThan(setup.indexOf('setPseudoError(true)'))
    // Rien d'autre de l'assistant n'est appelé ici (l'ouverture est dans App).
    expect(setup).not.toMatch(/consumeFirstRun\(|openWizard\(/)
  })

  it('9. crossWindowInstall synchronise l’assistant avec les autres stores enregistrés', () => {
    const install = source('src/renderer/src/store/crossWindowInstall.ts')
    expect(install).toContain("import { useOnboarding } from './onboarding'")
    expect(install).toContain('[useSettings, useBoards, useShortcuts, useTutorial, useOnboarding]')
  })
})
