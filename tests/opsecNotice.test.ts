/**
 * v2.0 — rappel « adresse IP / VPN » (OPSEC) avant une recherche qui quitte le poste :
 *  - règles pures (src/shared/opsecNotice) : qui déclenche, quand demander, ligne de contexte ;
 *  - réglages (store/settings) : migration depuis la version précédente, valeurs relues
 *    nettoyées, case des Paramètres ;
 *  - demande en cours (store/opsecNotice) : une seule promesse, ce que la réponse écrit ;
 *  - plusieurs fenêtres : une acceptation ou « Ne plus afficher » vaut pour toutes ;
 *  - rendu du dialogue (ordre des textes, bouton par défaut) et clés i18n.
 *
 * Les « fenêtres » sont simulées comme dans tests/crossWindow.test.ts : nouvelles instances
 * des VRAIS stores (vi.resetModules) sur un stockage commun. Aucun accès réseau.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ADDON_CATALOG, addonById } from '@shared/addonCatalog'
import type { ModuleInfo } from '@shared/cosintModules'
import {
  OPSEC_ACK_TTL_MS,
  OPSEC_CONTEXT_MAX_CONTACTS,
  OPSEC_NOTICE_VERSION,
  addonNeedsOpsecNotice,
  isOpsecNoticeHidden,
  moduleNeedsOpsecNotice,
  opsecContext,
  runNeedsOpsecNotice,
  sanitizeOpsecAckAt,
  sanitizeOpsecHiddenVersion,
  shouldAskOpsec,
  type OpsecAddon,
  type OpsecModule
} from '@shared/opsecNotice'
import { attachStorageSync, type PersistedStore, type StorageSyncEnv } from '@/store/crossWindow'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const HOUR = 60 * 60 * 1000
const NOW = Date.UTC(2026, 10, 22, 12, 0, 0)

function mod(over: Partial<ModuleInfo> & { name: string }): OpsecModule {
  return { slug: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), domains: ['example.org'], source: 'bundled', origin: 'bundled', ...over }
}

const ONLINE = mod({ name: 'GitHub profile' })
const OFFLINE = mod({ name: 'Phone parse', offline: true })
const WIDE = mod({ name: 'Username sites', opsecNotice: true, domains: ['a.example.org'], domainsTotal: 300 })

function addon(over: Partial<OpsecAddon> = {}): OpsecAddon {
  return {
    name: 'Outil',
    risk: 'active',
    opsecNotice: true,
    contacts: { fr: 'sites publics', en: 'public websites', pl: 'publiczne serwisy' },
    ...over
  }
}

// ——— Règles pures ———

describe('shouldAskOpsec — table de vérité', () => {
  const base = { needed: true, hiddenVersion: 0, ackAt: 0, now: NOW, networkLocal: false }

  it('première recherche en ligne : demander', () => {
    expect(shouldAskOpsec(base)).toBe(true)
  })

  it('rien ne quitte le poste : jamais', () => {
    for (const hiddenVersion of [0, OPSEC_NOTICE_VERSION, OPSEC_NOTICE_VERSION + 1]) {
      for (const ackAt of [0, NOW - 11 * HOUR, NOW - 13 * HOUR, NOW + HOUR]) {
        for (const networkLocal of [false, true]) {
          expect(shouldAskOpsec({ needed: false, hiddenVersion, ackAt, now: NOW, networkLocal })).toBe(false)
        }
      }
    }
  })

  it('mode 100 % local : jamais (la recherche est refusée ailleurs)', () => {
    for (const ackAt of [0, NOW - 11 * HOUR, NOW - 13 * HOUR, NOW + HOUR]) {
      expect(shouldAskOpsec({ ...base, ackAt, networkLocal: true })).toBe(false)
    }
  })

  it('« Ne plus afficher » : version masquée inférieure → demander ; égale ou supérieure → non', () => {
    expect(shouldAskOpsec({ ...base, hiddenVersion: OPSEC_NOTICE_VERSION - 1 })).toBe(true)
    expect(shouldAskOpsec({ ...base, hiddenVersion: OPSEC_NOTICE_VERSION })).toBe(false)
    expect(shouldAskOpsec({ ...base, hiddenVersion: OPSEC_NOTICE_VERSION + 1 })).toBe(false)
    // Masqué : l'ancienneté de la dernière acceptation ne compte plus.
    expect(shouldAskOpsec({ ...base, hiddenVersion: OPSEC_NOTICE_VERSION, ackAt: NOW - 13 * HOUR })).toBe(false)
  })

  it('dernière acceptation : 11 h → silence ; 13 h → demander ; jamais → demander ; futur → demander', () => {
    expect(shouldAskOpsec({ ...base, ackAt: NOW - 11 * HOUR })).toBe(false)
    expect(shouldAskOpsec({ ...base, ackAt: NOW - 13 * HOUR })).toBe(true)
    expect(shouldAskOpsec({ ...base, ackAt: 0 })).toBe(true)
    expect(shouldAskOpsec({ ...base, ackAt: NOW + HOUR })).toBe(true)
  })

  it('bornes des 12 heures', () => {
    expect(OPSEC_ACK_TTL_MS).toBe(12 * HOUR)
    expect(shouldAskOpsec({ ...base, ackAt: NOW })).toBe(false)
    expect(shouldAskOpsec({ ...base, ackAt: NOW - OPSEC_ACK_TTL_MS + 1 })).toBe(false)
    expect(shouldAskOpsec({ ...base, ackAt: NOW - OPSEC_ACK_TTL_MS })).toBe(true)
  })

  it('valeurs corrompues : traitées comme « jamais masqué, jamais accepté »', () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined, {}]) {
      expect(shouldAskOpsec({ ...base, hiddenVersion: bad as number })).toBe(true)
      expect(shouldAskOpsec({ ...base, ackAt: bad as number })).toBe(true)
    }
    expect(shouldAskOpsec({ ...base, needed: 'oui' as unknown as boolean })).toBe(false)
  })
})

describe('sanitizeOpsec*', () => {
  it('version masquée : entier ≥ 0, sinon 0', () => {
    expect(sanitizeOpsecHiddenVersion(0)).toBe(0)
    expect(sanitizeOpsecHiddenVersion(1)).toBe(1)
    expect(sanitizeOpsecHiddenVersion(7)).toBe(7)
    for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, '1', true, null, undefined, [], {}]) {
      expect(sanitizeOpsecHiddenVersion(bad)).toBe(0)
    }
    expect(isOpsecNoticeHidden(OPSEC_NOTICE_VERSION)).toBe(true)
    expect(isOpsecNoticeHidden(OPSEC_NOTICE_VERSION - 1)).toBe(false)
    expect(isOpsecNoticeHidden('1')).toBe(false)
  })

  it('dernière acceptation : entier ≥ 0 pas dans le futur, sinon 0', () => {
    expect(sanitizeOpsecAckAt(NOW - 1, NOW)).toBe(NOW - 1)
    expect(sanitizeOpsecAckAt(NOW, NOW)).toBe(NOW)
    expect(sanitizeOpsecAckAt(NOW + 1, NOW)).toBe(0)
    for (const bad of [-5, 12.5, Number.NaN, Number.POSITIVE_INFINITY, String(NOW - 1), true, null, undefined, {}]) {
      expect(sanitizeOpsecAckAt(bad, NOW)).toBe(0)
    }
  })
})

describe('moduleNeedsOpsecNotice', () => {
  it('module embarqué en ligne : oui, même sans opsec_notice', () => {
    expect(moduleNeedsOpsecNotice(ONLINE)).toBe(true)
    expect(moduleNeedsOpsecNotice(WIDE)).toBe(true)
    expect(moduleNeedsOpsecNotice(mod({ name: 'Market', source: 'market', origin: 'user' }))).toBe(true)
  })

  it('module embarqué ou du Market déclaré hors ligne : non', () => {
    expect(moduleNeedsOpsecNotice(OFFLINE)).toBe(false)
    expect(moduleNeedsOpsecNotice(mod({ name: 'Market hors ligne', source: 'market', origin: 'user', offline: true }))).toBe(false)
  })

  it('module personnel : TOUJOURS, même « offline: true » et sans opsec_notice', () => {
    expect(moduleNeedsOpsecNotice(mod({ name: 'Perso', source: 'personal', origin: 'user', offline: true }))).toBe(true)
    expect(moduleNeedsOpsecNotice(mod({ name: 'Perso', source: 'personal', origin: 'user', offline: true, domains: [] }))).toBe(true)
    expect(moduleNeedsOpsecNotice(mod({ name: 'Perso', source: 'personal', origin: 'user' }))).toBe(true)
  })

  it('provenance absente : déduite de l’origine (dossier utilisateur = personnel)', () => {
    expect(moduleNeedsOpsecNotice({ name: 'Sans source', domains: [], origin: 'user', offline: true })).toBe(true)
    expect(moduleNeedsOpsecNotice({ name: 'Sans source', domains: [], origin: 'bundled', offline: true })).toBe(false)
    // Provenance inconnue ou inattendue : tenue pour personnelle (« hors ligne » non cru).
    expect(moduleNeedsOpsecNotice({ name: 'Inconnu', domains: [], offline: true })).toBe(true)
    expect(
      moduleNeedsOpsecNotice({ name: 'Forgé', domains: [], origin: 'bundled', offline: true, source: 'officiel' as unknown as 'bundled' })
    ).toBe(true)
    expect(runNeedsOpsecNotice([{ name: 'Inconnu', domains: [], offline: true }])).toBe(true)
    // « offline » doit valoir strictement true.
    expect(moduleNeedsOpsecNotice({ name: 'x', domains: [], origin: 'bundled', offline: 'true' as unknown as true })).toBe(true)
  })
})

describe('addonNeedsOpsecNotice', () => {
  it('marqué et non intrusif : oui ; intrusif : jamais (il a son dialogue natif) ; non marqué : non', () => {
    expect(addonNeedsOpsecNotice({ risk: 'active', opsecNotice: true })).toBe(true)
    expect(addonNeedsOpsecNotice({ risk: 'passive', opsecNotice: true })).toBe(true)
    expect(addonNeedsOpsecNotice({ risk: 'intrusive', opsecNotice: true })).toBe(false)
    expect(addonNeedsOpsecNotice({ risk: 'passive', opsecNotice: false })).toBe(false)
    expect(addonNeedsOpsecNotice({ risk: 'active', opsecNotice: 'true' as unknown as boolean })).toBe(false)
  })

  it('catalogue réel : aucun add-on intrusif ne déclenche la fenêtre ; ExifTool non plus', () => {
    for (const entry of ADDON_CATALOG) {
      const expected = entry.opsecNotice === true && entry.risk !== 'intrusive'
      expect(addonNeedsOpsecNotice(entry), entry.id).toBe(expected)
      if (entry.risk === 'intrusive') expect(addonNeedsOpsecNotice(entry), entry.id).toBe(false)
    }
    expect(addonNeedsOpsecNotice(addonById('holehe')!)).toBe(false)
    expect(addonNeedsOpsecNotice(addonById('exiftool')!)).toBe(false)
    expect(addonNeedsOpsecNotice(addonById('sherlock')!)).toBe(true)
    expect(addonNeedsOpsecNotice(addonById('subfinder')!)).toBe(true)
  })
})

describe('opsecContext / runNeedsOpsecNotice', () => {
  it('additionne domainsTotal (sinon domains.length) sur les modules en ligne seulement', () => {
    const context = opsecContext([
      WIDE, // 300 (total du manifeste, la liste n'en montre qu'un)
      mod({ name: 'Deux hôtes', domains: ['a.example.org', 'b.example.org'] }), // 2
      OFFLINE, // ignoré
      mod({ name: 'Total invalide', domains: ['a.example.org'], domainsTotal: -4 }) // 1
    ])
    expect(context.count).toBe(303)
    expect(context.names).toBe('Username sites, Deux hôtes, Total invalide')
    expect(context.addonName).toBeNull()
    expect(context.contacts).toBeNull()
  })

  it('au plus 3 noms, puis « +N »', () => {
    const five = ['Un', 'Deux', 'Trois', 'Quatre', 'Cinq'].map((name) => mod({ name }))
    expect(opsecContext(five).names).toBe('Un, Deux, Trois +2')
    expect(opsecContext(five).count).toBe(5)
    expect(opsecContext(five.slice(0, 3)).names).toBe('Un, Deux, Trois')
    expect(opsecContext([OFFLINE]).names).toBe('')
    expect(opsecContext([]).count).toBe(0)
  })

  it('un module personnel « hors ligne » est nommé et compté (sa déclaration ne vaut pas garantie)', () => {
    const perso = mod({ name: 'Perso', source: 'personal', origin: 'user', offline: true, domains: ['a.example.org', 'b.example.org'] })
    const context = opsecContext([OFFLINE, perso])
    expect(context.names).toBe('Perso')
    expect(context.count).toBe(2)
  })

  it('un nom démesuré est coupé', () => {
    const context = opsecContext([mod({ name: 'x'.repeat(500) })])
    expect(context.names.length).toBeLessThanOrEqual(60)
    expect(context.names.endsWith('…')).toBe(true)
  })

  it('add-on : « contacts » coupé à 200 caractères par langue', () => {
    const long = { fr: 'é'.repeat(450), en: 'e'.repeat(201), pl: 'court' }
    const context = opsecContext([], addon({ name: 'Sherlock', contacts: long }))
    expect(context.addonName).toBe('Sherlock')
    expect(Array.from(context.contacts!.fr)).toHaveLength(OPSEC_CONTEXT_MAX_CONTACTS)
    expect(context.contacts!.fr.endsWith('…')).toBe(true)
    expect(Array.from(context.contacts!.en)).toHaveLength(200)
    expect(context.contacts!.pl).toBe('court')
    // 200 caractères tout juste : intact.
    expect(opsecContext([], addon({ contacts: { fr: 'a'.repeat(200), en: 'a', pl: 'a' } })).contacts!.fr).toBe('a'.repeat(200))
    // Jamais de coupe au milieu d'un caractère hors plan de base.
    const emoji = opsecContext([], addon({ contacts: { fr: '🛰'.repeat(300), en: 'a', pl: 'a' } })).contacts!.fr
    expect(Array.from(emoji)).toHaveLength(200)
    expect(emoji).toBe(`${'🛰'.repeat(199)}…`)
  })

  it('add-on intrusif ou non marqué : absent du contexte et ne déclenche rien', () => {
    expect(opsecContext([], addon({ risk: 'intrusive' })).addonName).toBeNull()
    expect(opsecContext([], addon({ opsecNotice: false })).contacts).toBeNull()
    expect(runNeedsOpsecNotice([], addon({ risk: 'intrusive' }))).toBe(false)
    expect(runNeedsOpsecNotice([], addon({ opsecNotice: false }))).toBe(false)
    expect(runNeedsOpsecNotice([], addon())).toBe(true)
    expect(runNeedsOpsecNotice([OFFLINE], null)).toBe(false)
    expect(runNeedsOpsecNotice([OFFLINE, ONLINE])).toBe(true)
    expect(runNeedsOpsecNotice([])).toBe(false)
  })

  it('catalogue réel : le texte « contacts » de chaque add-on tient dans la limite après coupe', () => {
    for (const entry of ADDON_CATALOG) {
      const context = opsecContext([], entry)
      if (!context.contacts) continue
      for (const lang of ['fr', 'en', 'pl'] as const) {
        expect(Array.from(context.contacts[lang]).length, `${entry.id}.${lang}`).toBeLessThanOrEqual(200)
      }
    }
  })
})

// ——— Fenêtres simulées (vrais stores, stockage commun) ———

class SharedStorage {
  readonly data = new Map<string, string>()
  readonly facades: WindowFacade[] = []
  /** true : toute écriture échoue (stockage plein). */
  failWrites = false
  /** Nombre d'écritures réussies. */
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
    if (this.shared.failWrites) throw new Error('QuotaExceededError')
    const previous = this.shared.data.get(key)
    this.shared.data.set(key, value)
    this.shared.writes += 1
    if (previous === value) return
    // Comme dans un navigateur : l'événement n'est émis que dans les AUTRES fenêtres.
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
      onWake: (listener) => {
        this.wakeListeners.add(listener)
        return () => this.wakeListeners.delete(listener)
      },
      defer: (task) => queueMicrotask(task)
    }
  }
}

interface AppWindow {
  settings: typeof import('@/store/settings').useSettings
  notice: typeof import('@/store/opsecNotice')
  dialog: typeof import('@/components/modules/OpsecNoticeDialog').OpsecNoticeDialog
  i18n: typeof import('@/i18n')
}

/** Ouvre une « fenêtre » : nouvelles instances des stores réels sur le stockage commun. */
async function openWindow(shared: SharedStorage): Promise<AppWindow> {
  const facade = shared.facade()
  vi.resetModules()
  vi.stubGlobal('window', { localStorage: facade })
  vi.stubGlobal('navigator', { language: 'fr-FR' })
  // Rendu « serveur » (HTML statique) : zustand y lit l'état INITIAL d'un magasin, pas son
  // état courant. Le magasin lu par le dialogue est donc servi par son état COURANT ; tout
  // le reste (actions, réglages, fonctions exportées) est le vrai. Enregistré à CHAQUE
  // fenêtre : chacune a ainsi sa propre instance.
  vi.doMock('@/store/opsecNotice', async (original) => {
    const actual = await original<typeof import('@/store/opsecNotice')>()
    const store = actual.useOpsecNotice
    const current = (selector: (state: ReturnType<typeof store.getState>) => unknown): unknown => selector(store.getState())
    return { ...actual, useOpsecNotice: Object.assign(current, store) }
  })
  const { useSettings } = await import('@/store/settings')
  const notice = await import('@/store/opsecNotice')
  const { OpsecNoticeDialog } = await import('@/components/modules/OpsecNoticeDialog')
  const i18n = await import('@/i18n')
  attachStorageSync([useSettings] as unknown as PersistedStore[], facade.env())
  return { settings: useSettings, notice, dialog: OpsecNoticeDialog, i18n }
}

function stored(shared: SharedStorage): { state: Record<string, unknown>; version: number } {
  return JSON.parse(shared.data.get('cosint:settings') ?? '{}') as { state: Record<string, unknown>; version: number }
}

/** Écrit des réglages tels qu'une version donnée de l'application les aurait laissés. */
function seed(shared: SharedStorage, version: number, state: Record<string, unknown>): void {
  shared.data.set('cosint:settings', JSON.stringify({ state: { theme: 'light', networkMode: 'standard', ...state }, version }))
}

afterEach(() => {
  vi.useRealTimers()
  vi.doUnmock('@/store/opsecNotice')
  vi.unstubAllGlobals()
})

describe('réglages — migration et relecture', () => {
  it('valeurs par défaut : jamais masqué, jamais accepté', async () => {
    const a = await openWindow(new SharedStorage())
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
  })

  it('la version de persistance a été augmentée d’un cran (10 → 11)', async () => {
    const a = await openWindow(new SharedStorage())
    expect(a.settings.persist.getOptions().version).toBe(11)
  })

  it('un état de la version précédente (10) se charge avec les deux champs à 0', async () => {
    const shared = new SharedStorage()
    seed(shared, 10, { disabledModules: ['rdap_ip'] })
    const a = await openWindow(shared)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
    // Le reste des réglages est conservé.
    expect(a.settings.getState().theme).toBe('light')
    expect(a.settings.getState().disabledModules).toEqual(['rdap_ip'])
  })

  it('migration : des valeurs présentes par accident dans un état antérieur sont remises à 0', async () => {
    const shared = new SharedStorage()
    seed(shared, 10, { opsecNoticeHiddenVersion: 1, opsecNoticeAckAt: Date.now() - HOUR })
    const a = await openWindow(shared)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
  })

  it('version courante : les valeurs valides sont relues telles quelles', async () => {
    const shared = new SharedStorage()
    const at = Date.now() - HOUR
    seed(shared, 11, { opsecNoticeHiddenVersion: 1, opsecNoticeAckAt: at })
    const a = await openWindow(shared)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(1)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(at)
  })

  it('version courante : valeur négative, non numérique ou dans le futur → 0', async () => {
    const cases: Array<Record<string, unknown>> = [
      { opsecNoticeHiddenVersion: -1, opsecNoticeAckAt: -1 },
      { opsecNoticeHiddenVersion: '1', opsecNoticeAckAt: String(Date.now() - HOUR) },
      { opsecNoticeHiddenVersion: 1.5, opsecNoticeAckAt: 12.5 },
      { opsecNoticeHiddenVersion: null, opsecNoticeAckAt: null },
      { opsecNoticeHiddenVersion: { v: 1 }, opsecNoticeAckAt: [1] },
      { opsecNoticeHiddenVersion: true, opsecNoticeAckAt: true }
    ]
    for (const state of cases) {
      const shared = new SharedStorage()
      seed(shared, 11, state)
      const a = await openWindow(shared)
      expect(a.settings.getState().opsecNoticeHiddenVersion, JSON.stringify(state)).toBe(0)
      expect(a.settings.getState().opsecNoticeAckAt, JSON.stringify(state)).toBe(0)
    }
    const shared = new SharedStorage()
    seed(shared, 11, { opsecNoticeHiddenVersion: 0, opsecNoticeAckAt: Date.now() + 24 * HOUR })
    const future = await openWindow(shared)
    expect(future.settings.getState().opsecNoticeAckAt).toBe(0)
  })

  it('les deux champs sont bien écrits dans le stockage', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const at = Date.now()
    a.settings.getState().setOpsecNoticeAckAt(at)
    a.settings.getState().setOpsecNoticeHiddenVersion(OPSEC_NOTICE_VERSION)
    expect(stored(shared).version).toBe(11)
    expect(stored(shared).state.opsecNoticeAckAt).toBe(at)
    expect(stored(shared).state.opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    // Valeurs invalides passées aux fonctions d'écriture : 0.
    a.settings.getState().setOpsecNoticeAckAt(-3)
    a.settings.getState().setOpsecNoticeHiddenVersion(Number.NaN)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
  })

  it('case des Paramètres : décocher masque ; recocher réaffiche ET efface la dernière acceptation', async () => {
    const a = await openWindow(new SharedStorage())
    const at = Date.now() - HOUR
    a.settings.getState().setOpsecNoticeAckAt(at)
    // Déjà actif : rien ne change (l'acceptation en cours est gardée).
    a.settings.getState().setOpsecNoticeEnabled(true)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(at)
    a.settings.getState().setOpsecNoticeEnabled(false)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    expect(a.notice.opsecNoticeDue([ONLINE])).toBeNull()
    a.settings.getState().setOpsecNoticeEnabled(true)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
    expect(a.notice.opsecNoticeDue([ONLINE])).not.toBeNull()
  })
})

describe('store/opsecNotice — la demande en cours', () => {
  it('accepté : promesse true, instant enregistré, version masquée inchangée', async () => {
    const a = await openWindow(new SharedStorage())
    const context = a.notice.opsecNoticeDue([ONLINE])!
    const promise = a.notice.requestOpsecNotice(context)
    expect(a.notice.useOpsecNotice.getState().pending?.context).toBe(context)
    const at = Date.now()
    a.notice.useOpsecNotice.getState().answer(true, false, at)
    await expect(promise).resolves.toBe(true)
    expect(a.notice.useOpsecNotice.getState().pending).toBeNull()
    expect(a.settings.getState().opsecNoticeAckAt).toBe(at)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
  })

  it('accepté avec la case : version du texte masquée', async () => {
    const a = await openWindow(new SharedStorage())
    const promise = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    a.notice.useOpsecNotice.getState().answer(true, true)
    await expect(promise).resolves.toBe(true)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    expect(a.settings.getState().opsecNoticeAckAt).toBeGreaterThan(0)
  })

  it('refusé : promesse false, rien n’est écrit — même case cochée', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const promise = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    a.notice.useOpsecNotice.getState().answer(false, true)
    await expect(promise).resolves.toBe(false)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
    expect(shared.data.has('cosint:settings')).toBe(false)
    // La demande revient donc à la recherche suivante.
    expect(a.notice.opsecNoticeDue([ONLINE])).not.toBeNull()
  })

  it('second appel pendant que le dialogue est ouvert : la MÊME promesse, un seul dialogue', async () => {
    const a = await openWindow(new SharedStorage())
    const first = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    const pending = a.notice.useOpsecNotice.getState().pending
    const second = a.notice.requestOpsecNotice(opsecContext([WIDE]))
    expect(second).toBe(first)
    expect(a.notice.useOpsecNotice.getState().pending).toBe(pending)
    a.notice.useOpsecNotice.getState().answer(true, false)
    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
    // Dialogue fermé : une nouvelle demande ouvre une nouvelle promesse.
    const third = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    expect(third).not.toBe(first)
    a.notice.useOpsecNotice.getState().answer(false, false)
    await expect(third).resolves.toBe(false)
  })

  it('accepté avec la case : UNE seule écriture porte l’instant et la version masquée', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const promise = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    const before = shared.writes
    a.notice.useOpsecNotice.getState().answer(true, true, NOW)
    await expect(promise).resolves.toBe(true)
    expect(shared.writes - before).toBe(1)
    expect(stored(shared).state.opsecNoticeAckAt).toBe(NOW)
    expect(stored(shared).state.opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
  })

  it('stockage en échec (plein) : la promesse se résout quand même, la réponse tient en mémoire', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    shared.failWrites = true
    const accepted = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    const at = Date.now()
    expect(() => a.notice.useOpsecNotice.getState().answer(true, true, at)).not.toThrow()
    // Sans résolution, la recherche resterait suspendue sans message, dialogue fermé.
    await expect(accepted).resolves.toBe(true)
    expect(a.notice.useOpsecNotice.getState().pending).toBeNull()
    expect(a.settings.getState().opsecNoticeAckAt).toBe(at)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    expect(a.notice.opsecNoticeDue([ONLINE])).toBeNull()
    // Refus : résolu false, toujours rien d'écrit.
    // Le défaut est réel : une écriture directe des réglages lève bien ici.
    expect(() => a.settings.getState().setOpsecNoticeAckAt(0)).toThrow()
    const declined = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    a.notice.useOpsecNotice.getState().answer(false, true)
    await expect(declined).resolves.toBe(false)
  })

  it('répondre sans demande en cours : sans effet', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    a.notice.useOpsecNotice.getState().answer(true, true)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
  })

  it('la suite de la promesse lit des réglages déjà à jour (pas de second dialogue)', async () => {
    const a = await openWindow(new SharedStorage())
    const promise = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    const seen = promise.then(() => a.notice.opsecNoticeDue([ONLINE]))
    a.notice.useOpsecNotice.getState().answer(true, false)
    await expect(seen).resolves.toBeNull()
  })

  it('opsecNoticeDue : rien si hors ligne seulement, si 100 % local, pendant 12 heures ; de nouveau après', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const a = await openWindow(new SharedStorage())
    expect(a.notice.opsecNoticeDue([OFFLINE])).toBeNull()
    expect(a.notice.opsecNoticeDue([])).toBeNull()
    expect(a.notice.opsecNoticeDue([], addonById('holehe'))).toBeNull()
    expect(a.notice.opsecNoticeDue([], addonById('exiftool'))).toBeNull()
    expect(a.notice.opsecNoticeDue([], addonById('sherlock'))?.addonName).toBe('Sherlock')
    expect(a.notice.opsecNoticeDue([OFFLINE, ONLINE])?.names).toBe('GitHub profile')
    // Module personnel seul, même « hors ligne ».
    expect(a.notice.opsecNoticeDue([mod({ name: 'Perso', source: 'personal', origin: 'user', offline: true })])).not.toBeNull()

    a.settings.getState().setNetworkMode('local')
    expect(a.notice.opsecNoticeDue([ONLINE])).toBeNull()
    a.settings.getState().setNetworkMode('standard')

    void a.notice.requestOpsecNotice(a.notice.opsecNoticeDue([ONLINE])!)
    a.notice.useOpsecNotice.getState().answer(true, false)
    expect(a.notice.opsecNoticeDue([ONLINE])).toBeNull()
    vi.setSystemTime(NOW + 11 * HOUR)
    expect(a.notice.opsecNoticeDue([ONLINE])).toBeNull()
    vi.setSystemTime(NOW + 13 * HOUR)
    expect(a.notice.opsecNoticeDue([ONLINE])).not.toBeNull()
    // Horloge passée en paramètre (même règle).
    expect(a.notice.opsecNoticeDue([ONLINE], null, NOW + HOUR)).toBeNull()
  })
})

describe('plusieurs fenêtres — une acceptation vaut pour toutes', () => {
  it('acceptée dans une fenêtre : pas de dialogue dans l’autre pendant 12 heures', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    expect(b.notice.opsecNoticeDue([ONLINE])).not.toBeNull()
    void a.notice.requestOpsecNotice(a.notice.opsecNoticeDue([ONLINE])!)
    a.notice.useOpsecNotice.getState().answer(true, false)
    expect(b.settings.getState().opsecNoticeAckAt).toBe(NOW)
    expect(b.notice.opsecNoticeDue([ONLINE])).toBeNull()
    // Une fenêtre ouverte ENSUITE (nouveau tableau) ne demande pas non plus.
    const c = await openWindow(shared)
    expect(c.notice.opsecNoticeDue([WIDE])).toBeNull()
    vi.setSystemTime(NOW + 13 * HOUR)
    expect(b.notice.opsecNoticeDue([ONLINE])).not.toBeNull()
    expect(c.notice.opsecNoticeDue([ONLINE])).not.toBeNull()
  })

  it('« Ne plus afficher » coché dans une fenêtre : tenu dans l’autre, et après un redémarrage', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    void a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    a.notice.useOpsecNotice.getState().answer(true, true)
    expect(b.settings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    // Bien après les 12 heures, toujours silencieux, dans une fenêtre neuve (redémarrage).
    vi.setSystemTime(NOW + 30 * 24 * HOUR)
    expect(b.notice.opsecNoticeDue([ONLINE])).toBeNull()
    const restarted = await openWindow(shared)
    expect(restarted.settings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    expect(restarted.notice.opsecNoticeDue([WIDE])).toBeNull()
  })

  it('l’écriture d’une fenêtre n’annule pas l’acceptation faite dans une autre', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    void a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    a.notice.useOpsecNotice.getState().answer(true, true)
    // B écrit un AUTRE réglage : les deux champs de A restent dans le stockage.
    b.settings.getState().setTheme('light')
    expect(stored(shared).state.opsecNoticeAckAt).toBe(NOW)
    expect(stored(shared).state.opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
  })

  it('réactivé depuis les Paramètres d’une fenêtre : le rappel revient dans l’autre', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    void a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    a.notice.useOpsecNotice.getState().answer(true, true)
    expect(b.notice.opsecNoticeDue([ONLINE])).toBeNull()
    b.settings.getState().setOpsecNoticeEnabled(true)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(0)
    expect(a.settings.getState().opsecNoticeAckAt).toBe(0)
    expect(a.notice.opsecNoticeDue([ONLINE])).not.toBeNull()
  })

  it('dialogue ouvert dans deux fenêtres : coché dans l’une, accepté sans la case dans l’autre → reste masqué', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    const inA = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    const inB = b.notice.requestOpsecNotice(opsecContext([WIDE]))
    a.notice.useOpsecNotice.getState().answer(true, true)
    vi.setSystemTime(NOW + HOUR)
    b.notice.useOpsecNotice.getState().answer(true, false)
    await expect(Promise.all([inA, inB])).resolves.toEqual([true, true])
    expect(stored(shared).state.opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    expect(stored(shared).state.opsecNoticeAckAt).toBe(NOW + HOUR)
    expect(a.settings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    // Refusé dans une fenêtre après acceptation dans l'autre : l'acceptation tient.
    b.settings.getState().setOpsecNoticeEnabled(true)
    const again = a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    void b.notice.requestOpsecNotice(opsecContext([ONLINE]))
    b.notice.useOpsecNotice.getState().answer(true, false)
    a.notice.useOpsecNotice.getState().answer(false, true)
    await expect(again).resolves.toBe(false)
    expect(stored(shared).state.opsecNoticeAckAt).toBe(NOW + HOUR)
    expect(stored(shared).state.opsecNoticeHiddenVersion).toBe(0)
  })

  it('une demande ouverte reste propre à sa fenêtre (état d’UI, jamais partagé)', async () => {
    const shared = new SharedStorage()
    const a = await openWindow(shared)
    const b = await openWindow(shared)
    void a.notice.requestOpsecNotice(opsecContext([ONLINE]))
    expect(a.notice.useOpsecNotice.getState().pending).not.toBeNull()
    expect(b.notice.useOpsecNotice.getState().pending).toBeNull()
    a.notice.useOpsecNotice.getState().answer(false, false)
  })
})

// ——— Rendu du dialogue ———

async function render(win: AppWindow): Promise<string> {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  return renderToStaticMarkup(createElement(win.dialog))
}

describe('OpsecNoticeDialog — rendu', () => {
  it('aucune demande : rien n’est rendu', async () => {
    const a = await openWindow(new SharedStorage())
    expect(await render(a)).toBe('')
  })

  it('ordre : titre, contexte, quatre paragraphes, case, boutons ; « Annuler » par défaut', async () => {
    const a = await openWindow(new SharedStorage())
    a.i18n.setLocale('fr')
    void a.notice.requestOpsecNotice(opsecContext([WIDE, ONLINE]))
    const html = await render(a)
    expect(html).toContain('role="alertdialog"')
    expect(html).toContain('cm-modal-overlay')
    const context = 'À lancer : Username sites, GitHub profile — environ 301 sites ou services contactés.'
    const parts = [
      fr['modules.opsec.title'],
      context,
      fr['modules.opsec.body1'],
      fr['modules.opsec.body2'],
      fr['modules.opsec.body3'],
      fr['modules.opsec.body4b'],
      'type="checkbox"',
      fr['modules.opsec.dontShow'],
      'data-opsec="cancel"',
      'data-opsec="run"'
    ]
    let from = 0
    for (const part of parts) {
      const at = html.indexOf(part, from)
      expect(at, part).toBeGreaterThanOrEqual(0)
      from = at + part.length
    }
    // Focus à l'ouverture sur « Annuler », jamais sur « Lancer » ; case décochée.
    const cancel = /<button[^>]*data-opsec="cancel"[^>]*>/.exec(html)?.[0] ?? ''
    const run = /<button[^>]*data-opsec="run"[^>]*>/.exec(html)?.[0] ?? ''
    expect(cancel).toContain('autofocus')
    expect(run).not.toContain('autofocus')
    expect(html).toContain(`>${fr['modules.opsec.cancel']}</button>`)
    expect(html).toContain(`>${fr['modules.opsec.run']}</button>`)
    expect(/<input[^>]*type="checkbox"[^>]*>/.exec(html)?.[0]).not.toContain('checked')
    expect(html).not.toContain('data-opsec="context-addon"')
    a.notice.useOpsecNotice.getState().answer(false, false)
  })

  it('add-on : ligne « contacte », dans la langue de l’interface, sans double point final', async () => {
    const a = await openWindow(new SharedStorage())
    const entry = addon({ name: 'Sherlock', contacts: { fr: 'des sites publics.', en: 'public websites.', pl: 'publiczne serwisy.' } })
    void a.notice.requestOpsecNotice(opsecContext([], entry))
    a.i18n.setLocale('en')
    const english = await render(a)
    expect(english).toContain('About to run: Sherlock — contacts: public websites.')
    expect(english).not.toContain('websites..')
    expect(english).toContain(en['modules.opsec.title'])
    expect(english).not.toContain('data-opsec="context"')
    a.i18n.setLocale('pl')
    const polish = await render(a)
    expect(polish).toContain('Do uruchomienia: Sherlock — kontaktuje się z: publiczne serwisy.')
    expect(polish).toContain(pl['modules.opsec.body3'])
    a.i18n.setLocale('fr')
    a.notice.useOpsecNotice.getState().answer(false, false)
  })

  it('modules et add-on dans la même recherche : les deux lignes', async () => {
    const a = await openWindow(new SharedStorage())
    a.i18n.setLocale('fr')
    void a.notice.requestOpsecNotice(opsecContext([ONLINE], addon({ name: 'Maigret' })))
    const html = await render(a)
    expect(html).toContain('data-opsec="context"')
    expect(html).toContain('data-opsec="context-addon"')
    expect(html).toContain('À lancer : Maigret — contacte : sites publics.')
    a.notice.useOpsecNotice.getState().answer(false, false)
  })

  it('un nom de module hostile est échappé', async () => {
    const a = await openWindow(new SharedStorage())
    void a.notice.requestOpsecNotice(opsecContext([mod({ name: '<img src=x onerror=1>' })]))
    const html = await render(a)
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
    a.notice.useOpsecNotice.getState().answer(false, false)
  })
})

describe('i18n — clés du rappel', () => {
  const KEYS = [
    'modules.opsec.title',
    'modules.opsec.body1',
    'modules.opsec.body2',
    'modules.opsec.body3',
    'modules.opsec.body4b',
    'modules.opsec.context',
    'modules.opsec.contextAddon',
    'modules.opsec.run',
    'modules.opsec.cancel',
    'modules.opsec.dontShow',
    'settings.opsecNotice',
    'settings.opsecNoticeDesc'
  ] as const

  it('présentes et non vides en fr, en, pl ; paramètres attendus', () => {
    for (const dict of [fr, en, pl] as Array<Record<string, string>>) {
      for (const key of KEYS) expect(dict[key], key).toMatch(/\S/)
      expect(dict['modules.opsec.context']).toContain('{names}')
      expect(dict['modules.opsec.context']).toContain('{count}')
      expect(dict['modules.opsec.contextAddon']).toContain('{names}')
      expect(dict['modules.opsec.contextAddon']).toContain('{contacts}')
      // Le conseil complet : le VPN doit couvrir tout l'ordinateur.
      expect(dict['modules.opsec.body3']).toContain('VPN')
    }
  })
})
