/**
 * v2.0 (T-0016, L7, plan §6.3, D9, D12) — le Market rangé par packs
 * (components/modules/market : marketUi, MarketGrid, MarketCard, MarketDetails) :
 *  - sections par pack : chaque fiche UNE fois, dans son pack maison, puis « Autres modules » ;
 *  - « Installer le pack » : jamais un module « à cocher vous-même » ni un add-on, calcul sur
 *    toutes les fiches, désactivé pendant une autre opération, message de résultat (raison
 *    après un point, pack interrompu annoncé avec ses modules restants, jamais en succès) ;
 *  - badges « Jamais essayé en réel » et « À cocher vous-même » (ce dernier tant que le module
 *    est disponible) ; phrase de chaque pack en infobulle, 2 lignes au plus en fenêtre basse ;
 *  - notice et licences des modules livrés (dns_records, github_profile, username_sites) ;
 *  - ligne « hors ligne » d'un module livré (phone_parse, disposable_email), jamais d'un personnel ;
 *  - nom traduit d'un module livré ; flèches du clavier d'une section à l'autre.
 *
 * Lit le VRAI catalogue (cosint/market/index.json) et le vrai catalogue des add-ons. Aucun
 * réseau, aucun Python.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ADDON_CATALOG, type AddonInfo } from '@shared/addonCatalog'
import type { AddonCatalogEntry } from '@shared/addons/types'
import { NEVER_TRIED_LIVE_MODULES } from '@shared/cosintModules'
import {
  MARKET_ERROR_CODES,
  buildMarketItems,
  marketText,
  parseMarketIndex,
  type MarketIndex,
  type MarketModuleItem,
  type MarketRecord
} from '@shared/moduleMarket'
import type { MarketPackResult } from '@/store/market'
import { MODULE_PACKS, OPT_IN_MODULES, PACK_IDS, homePackOf, packById, packOfAddon, type PackId } from '@shared/modulePacks'
import { MODULE_NAMES } from '@shared/moduleNames'
import {
  MARKET_SECTION_IDS,
  buildMarketCards,
  filterMarketItems,
  groupMarketItems,
  marketCardLabel,
  marketDataSource,
  marketErrorMessage,
  marketGridMove,
  marketImportPlan,
  marketItemPlan,
  marketLicenseRows,
  marketModuleNames,
  marketNoticeInEnglish,
  marketPackPlan,
  marketPackPlans,
  marketPackProgress,
  marketPackToast,
  marketPacksLine,
  marketSectionTitle,
  marketShowsNotice,
  marketShowsOfflineLine,
  marketShowsOptIn,
  searchMarketItems,
  sortMarketItems,
  type MarketContext,
  type MarketItem
} from '@/components/modules/market/marketUi'
import { MarketDetails } from '@/components/modules/market/MarketDetails'
import { MarketCard } from '@/components/modules/market/MarketCard'
import { MarketGrid } from '@/components/modules/market/MarketGrid'
import { setLocale, t, tn, type MessageKey } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const ROOT = join(__dirname, '..')
const SRC = join(ROOT, 'src', 'renderer', 'src', 'components', 'modules', 'market')

function loadIndex(): MarketIndex {
  const index = parseMarketIndex(readFileSync(join(ROOT, 'cosint', 'market', 'index.json'), 'utf8'))
  if (!index) throw new Error('cosint/market/index.json illisible')
  return index
}

const INDEX = loadIndex()

setLocale('fr')
afterEach(() => setLocale('fr'))

/** Add-on du catalogue, état « absent » (comme tests/marketUi.test.ts). */
function addonInfo(entry: AddonCatalogEntry): AddonInfo {
  return {
    id: entry.id,
    slug: entry.slug,
    name: entry.name,
    version: entry.version,
    installedVersion: null,
    repo: entry.repo,
    license: entry.license,
    risk: entry.risk,
    input: entry.input,
    inputs: [...entry.inputs],
    installType: entry.install.type,
    contacts: entry.contacts,
    notice: entry.notice,
    approxSizeMb: entry.approxSizeMb,
    unmaintained: entry.unmaintained === true,
    state: 'absent',
    sizeBytes: null,
    consent: false,
    installing: false,
    running: false,
    problem: null
  }
}

const ADDONS = ADDON_CATALOG.map(addonInfo)

function record(slug: string, version: string): MarketRecord {
  return { slug, source: 'market', version, digest: 'x'.repeat(64), installedAt: '2026-12-09T00:00:00.000Z' }
}

/** Fiches du vrai catalogue (poste neuf par défaut). */
function realItems(
  opts: { records?: MarketRecord[]; userDirs?: string[]; locale?: 'fr' | 'en' | 'pl'; addons?: boolean } = {}
): MarketItem[] {
  const modules = buildMarketItems({
    index: INDEX,
    records: opts.records ?? [],
    installed: [],
    userDirs: opts.userDirs ?? [],
    modifiedSlugs: []
  })
  return buildMarketCards({
    addons: opts.addons === false ? [] : ADDONS,
    modules,
    disabledModules: [],
    busySlug: null,
    installingAddons: [],
    locale: opts.locale ?? 'fr'
  })
}

const CTX: MarketContext = { networkLocal: false, pythonReady: true, canEdit: true, busySlug: null, importing: false }

const byId = (items: readonly MarketItem[], id: string): MarketItem => {
  const item = items.find((i) => i.id === id)
  if (!item) throw new Error(`fiche absente : ${id}`)
  return item
}
const moduleItem = (items: readonly MarketItem[], slug: string): MarketItem => byId(items, `module:${slug}`)

/** Échappement de renderToStaticMarkup (texte d'un nœud). */
function html(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
}

function details(item: MarketItem, ctx: MarketContext = CTX): string {
  return renderToStaticMarkup(
    createElement(MarketDetails, {
      item,
      plan: marketItemPlan(item, ctx),
      addonOp: null,
      headingRef: { current: null },
      onBack: () => undefined,
      onAction: () => undefined,
      onRunFile: null
    })
  )
}

function cardHtml(item: MarketItem): string {
  return renderToStaticMarkup(
    createElement(MarketCard, { item, plan: marketItemPlan(item, CTX), onOpen: () => undefined, onAction: () => undefined })
  )
}

function gridHtml(items: MarketItem[], ctx: MarketContext = CTX, packProgress: string | null = null): string {
  return renderToStaticMarkup(
    createElement(MarketGrid, {
      sections: groupMarketItems(items),
      count: items.length,
      screen: { view: 'list', message: null, moduleError: null, canRetry: false, canClear: false, offerImport: false },
      ctx,
      importPlan: marketImportPlan(ctx),
      packPlans: marketPackPlans(items, ctx),
      packProgress,
      onOpen: () => undefined,
      onAction: () => undefined,
      onInstallPack: () => undefined,
      onClear: () => undefined,
      onImport: () => undefined
    })
  )
}

const count = (text: string, needle: string): number => text.split(needle).length - 1

// ─────────────────────────────────────────────────────────────────────

describe('sections par pack (groupMarketItems)', () => {
  const items = realItems()
  const sections = groupMarketItems(items)

  it('ordre des packs, puis « Autres modules » ; aucune section vide', () => {
    const ids = sections.map((s) => s.id)
    expect(ids).toEqual(MARKET_SECTION_IDS.filter((id) => ids.includes(id)))
    // Poste neuf : chaque pack a au moins une fiche, « Autres » n'a rien à montrer.
    expect(ids).toEqual([...PACK_IDS])
    for (const section of sections) expect(section.items.length, section.id).toBeGreaterThan(0)
  })

  it('chaque fiche une seule fois (data-market-id unique), aucune perdue', () => {
    const ids = sections.flatMap((s) => s.items.map((i) => i.id))
    expect(ids.length).toBe(items.length)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('module listé par deux packs : une fiche, dans son pack maison', () => {
    const sectionOf = (id: string): string | undefined => sections.find((s) => s.items.some((i) => i.id === id))?.id
    expect(sectionOf('module:dns_records')).toBe('domain')
    expect(sectionOf('module:disposable_email')).toBe('email')
    // Les modules IP (kind « domain » dans l'index) vont dans IP, pas dans Domaines.
    for (const slug of ['rdap_ip', 'ipwhois_geo', 'ip_network_report']) expect(sectionOf(`module:${slug}`), slug).toBe('ip')
    for (const item of items) {
      if (item.module) expect(sectionOf(item.id), item.id).toBe(homePackOf(item.slug))
      else expect(sectionOf(item.id), item.id).toBe(packOfAddon(item.slug))
    }
  })

  it('add-ons dans le pack qui les propose ; plus aucune fiche PhoneInfoga', () => {
    const sectionOf = (id: string): string | undefined => sections.find((s) => s.items.some((i) => i.id === id))?.id
    expect(sectionOf('addon:sherlock')).toBe('pseudo')
    expect(sectionOf('addon:holehe')).toBe('email')
    expect(sectionOf('addon:subfinder')).toBe('domain')
    expect(sectionOf('addon:exiftool')).toBe('places')
    expect(items.some((i) => i.slug === 'phoneinfoga')).toBe(false)
    for (const pack of MODULE_PACKS) for (const id of pack.addons) expect(sectionOf(`addon:${id}`), id).toBe(pack.id)
  })

  it('module personnel (même du slug d’un module du catalogue) : « Autres modules », sans pack', () => {
    const withPersonal = realItems({ userDirs: ['mon_module', 'rdap_ip'] })
    const groups = groupMarketItems(withPersonal)
    const other = groups.find((s) => s.id === 'other')
    expect(groups[groups.length - 1].id).toBe('other')
    expect(other?.items.map((i) => i.slug).sort()).toEqual(['mon_module', 'rdap_ip'])
    const conflict = moduleItem(withPersonal, 'rdap_ip')
    expect(conflict.module?.source).toBe('personal')
    expect(conflict).toMatchObject({ packs: [], homePack: null, optIn: false, neverTried: false })
    expect(marketSectionTitle('other')).toBe(fr['packs.market.other'])
  })

  it('le tri choisi s’applique dans chaque section ; un filtre ne laisse aucune section vide', () => {
    const sorted = sortMarketItems(items, 'name')
    for (const section of groupMarketItems(sorted)) {
      const names = section.items.map((i) => i.name)
      expect(names, section.id).toEqual(sorted.filter((i) => section.items.includes(i)).map((i) => i.name))
    }
    const addonsOnly = groupMarketItems(filterMarketItems(items, { segment: 'addon', kindFilter: null, stateFilter: null }))
    expect(addonsOnly.map((s) => s.id)).toEqual(['pseudo', 'email', 'domain', 'places'])
    expect(groupMarketItems([])).toEqual([])
  })
})

describe('« Installer le pack » (marketPackPlan)', () => {
  const items = realItems()

  it('jamais un module « à cocher vous-même » ni un add-on ; seulement des modules du Market disponibles', () => {
    for (const id of PACK_IDS) {
      const plan = marketPackPlan(id, items, CTX)
      for (const slug of plan.slugs) {
        expect(OPT_IN_MODULES.has(slug), `${id} ${slug}`).toBe(false)
        expect(packById(id)?.market, `${id} ${slug}`).toContain(slug)
        expect(moduleItem(items, slug).module).toMatchObject({ source: 'market', state: 'available' })
      }
      expect(plan.slugs.some((slug) => ADDON_CATALOG.some((a) => a.id === slug))).toBe(false)
    }
  })

  it('poste neuf : bouton sur IP, Entreprises et Lieux seulement (Q1 : deux modules chacun)', () => {
    const plans = marketPackPlans(items, CTX)
    expect(plans.ip.slugs).toEqual(['rdap_ip', 'ipwhois_geo'])
    expect(plans.company.slugs).toEqual(['fr_company_registry', 'gleif_lei'])
    expect(plans.places.slugs).toEqual(['fr_address_geocode', 'btc_address'])
    for (const id of ['pseudo', 'email', 'phone', 'domain', 'person'] as PackId[]) {
      expect(plans[id], id).toMatchObject({ slugs: [], show: false })
    }
    for (const id of ['ip', 'company', 'places'] as PackId[]) {
      expect(plans[id], id).toMatchObject({ show: true, disabled: false, blockedBy: null, working: false })
    }
  })

  it('installé, à mettre à jour ou en conflit avec un module personnel : exclu', () => {
    const later = realItems({ records: [record('rdap_ip', '0.1.0'), record('gleif_lei', '0.0.1')], userDirs: ['btc_address'] })
    expect(moduleItem(later, 'gleif_lei').state).toBe('update')
    expect(marketPackPlan('ip', later, CTX).slugs).toEqual(['ipwhois_geo'])
    expect(marketPackPlan('company', later, CTX).slugs).toEqual(['fr_company_registry'])
    expect(marketPackPlan('places', later, CTX).slugs).toEqual(['fr_address_geocode'])
    const all = realItems({ records: [record('rdap_ip', '9.0.0'), record('ipwhois_geo', '9.0.0')] })
    expect(marketPackPlan('ip', all, CTX)).toMatchObject({ slugs: [], show: false })
  })

  it('visiteur : pas de bouton ; autre opération en cours : désactivé ; ce pack en cours : « working »', () => {
    expect(marketPackPlan('ip', items, { ...CTX, canEdit: false })).toMatchObject({
      show: false,
      disabled: true,
      blockedBy: 'modules.market.blocked.readOnly'
    })
    expect(marketPackPlan('ip', items, { ...CTX, busySlug: 'gleif_lei' }).disabled).toBe(true)
    expect(marketPackPlan('ip', items, { ...CTX, importing: true }).disabled).toBe(true)
    expect(marketPackPlan('ip', items, { ...CTX, packBusy: 'company' })).toMatchObject({ disabled: true, working: false })
    expect(marketPackPlan('ip', items, { ...CTX, packBusy: 'ip' })).toMatchObject({ show: true, disabled: true, working: true })
    // Le bouton reste affiché jusqu'à la fin, même quand tout vient d'être installé.
    const done = realItems({ records: [record('rdap_ip', '9.0.0'), record('ipwhois_geo', '9.0.0')] })
    expect(marketPackPlan('ip', done, { ...CTX, packBusy: 'ip' })).toMatchObject({ slugs: [], show: true, working: true })
  })

  it('pendant un pack, aucune autre opération de module ni import', () => {
    const ctx = { ...CTX, packBusy: 'ip' as const }
    expect(marketItemPlan(moduleItem(items, 'gleif_lei'), ctx)).toMatchObject({ primary: 'install', disabled: true })
    expect(marketImportPlan(ctx)).toMatchObject({ disabled: true, reason: null, importing: false })
    expect(marketItemPlan(moduleItem(items, 'gleif_lei'), { ...CTX, packBusy: null }).disabled).toBe(false)
  })

  it('calcul sur TOUTES les fiches : la fenêtre ne passe jamais la liste filtrée', () => {
    const searched = searchMarketItems(items, 'ipwho')
    expect(marketPackPlan('ip', searched, CTX).slugs).toEqual(['ipwhois_geo'])
    expect(marketPackPlan('ip', items, CTX).slugs).toEqual(['rdap_ip', 'ipwhois_geo'])
    const dialog = readFileSync(join(SRC, 'MarketDialog.tsx'), 'utf8')
    expect(dialog).toContain('marketPackPlans(allItems, ctx)')
    expect(dialog).toContain('marketPackPlan(id, allItems, ctx)')
    expect(dialog).toContain('groupMarketItems(visible)')
    // Rien ne s'installe à l'ouverture : un seul appel, celui du bouton.
    expect(count(dialog, 'installMany(')).toBe(1)
  })

  it('suivi « Installation 1 sur 2 : nom… » d’après le module en cours', () => {
    const run = { id: 'ip' as const, slugs: ['rdap_ip', 'ipwhois_geo'], names: ['RDAP IP', 'ipwho.is'] }
    expect(marketPackProgress(run, 'ipwhois_geo')).toBe(t('packs.market.installProgress', { index: 2, total: 2, name: 'ipwho.is' }))
    expect(marketPackProgress(run, null)).toBeNull()
    expect(marketPackProgress(run, 'gleif_lei')).toBeNull()
    expect(marketPackProgress(null, 'rdap_ip')).toBeNull()
    expect(marketModuleNames(items)('rdap_ip')).toBe(moduleItem(items, 'rdap_ip').name)
    expect(marketModuleNames(items)('inconnu')).toBe('inconnu')
  })
})

describe('message de résultat (marketPackToast)', () => {
  const nameOf = (slug: string): string => `«${slug}»`

  it('tout installé : succès, au pluriel', () => {
    const toast = marketPackToast('Adresses IP', { installed: ['rdap_ip', 'ipwhois_geo'], failed: [], stopped: false })
    expect(toast).toEqual({ message: '« Adresses IP » : 2 modules installés.', kind: 'success' })
    expect(marketPackToast('Adresses IP', { installed: ['rdap_ip'], failed: [], stopped: false })?.message).toBe(
      '« Adresses IP » : 1 module installé.'
    )
  })

  it('rien à installer (déjà là) : information, pas une erreur', () => {
    const toast = marketPackToast('IP', { installed: [], failed: [{ slug: 'rdap_ip', error: 'already-installed' }], stopped: false })
    expect(toast).toEqual({ message: t('packs.market.installNothing', { pack: 'IP' }), kind: 'info' })
  })

  it('arrêt : où et pourquoi, après les modules déjà installés', () => {
    const toast = marketPackToast(
      'IP',
      { installed: ['rdap_ip'], failed: [{ slug: 'ipwhois_geo', error: 'locked' }], stopped: true },
      nameOf
    )
    expect(toast?.kind).toBe('error')
    expect(toast?.message).toContain('1 module installé')
    expect(toast?.message).toContain(t('packs.market.installStopped', { pack: 'IP', name: '«ipwhois_geo»', reason: t('modules.market.error.locked') }))
  })

  it('échec sans arrêt (conflit) : annoncé', () => {
    const conflict = marketPackToast(
      'IP',
      { installed: ['ipwhois_geo'], failed: [{ slug: 'rdap_ip', error: 'slug-conflict' }], stopped: false },
      nameOf
    )
    expect(conflict?.kind).toBe('error')
    expect(conflict?.message).toContain(t('packs.market.installFailed', { name: '«rdap_ip»', reason: t('modules.market.error.slug-conflict') }))
  })

  // T16-TXT-1 : la raison est une phrase complète (majuscule, point final) : elle suit un
  // point, jamais entre parenthèses (plus de « (Un module porte déjà cet identifiant.). »).
  it('chaîne complète, dans les 3 langues : la raison suit un point, sans parenthèses', () => {
    const conflict: MarketPackResult = { installed: ['ipwhois_geo'], failed: [{ slug: 'rdap_ip', error: 'slug-conflict' }], stopped: false }
    const locked: MarketPackResult = { installed: ['rdap_ip'], failed: [{ slug: 'ipwhois_geo', error: 'locked' }], stopped: true }
    const expected = {
      fr: [
        '« IP » : 1 module installé. « rdap_ip » non installé. Un module porte déjà cet identifiant.',
        '« IP » : 1 module installé. « IP » : installation arrêtée sur « ipwhois_geo ». Dossier verrouillé par un autre programme : fermez-le puis réessayez.'
      ],
      en: [
        '“IP”: 1 module installed. “rdap_ip” not installed. A module already uses this identifier.',
        '“IP”: 1 module installed. “IP”: installation stopped at “ipwhois_geo”. Folder locked by another program: close it and try again.'
      ],
      pl: [
        '„IP”: zainstalowano 1 moduł. Nie zainstalowano „rdap_ip”. Moduł o tym identyfikatorze już istnieje.',
        '„IP”: zainstalowano 1 moduł. „IP”: instalacja przerwana na „ipwhois_geo”. Folder jest zablokowany przez inny program: zamknij go i spróbuj ponownie.'
      ]
    } as const
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      expect(marketPackToast('IP', conflict), locale).toEqual({ message: expected[locale][0], kind: 'error' })
      expect(marketPackToast('IP', locked), locale).toEqual({ message: expected[locale][1], kind: 'error' })
      // Toutes les raisons annoncées : jamais « .). », jamais « (Majuscule ».
      for (const error of MARKET_ERROR_CODES) {
        if (error === 'declined' || error === 'cancelled' || error === 'already-installed') continue
        const failed = marketPackToast('IP', { installed: [], failed: [{ slug: 'a', error }], stopped: false })?.message ?? ''
        const stopped = marketPackToast('IP', { installed: [], failed: [{ slug: 'a', error }], stopped: true })?.message ?? ''
        for (const message of [failed, stopped]) {
          expect(message, `${locale} ${error}`).toContain(marketErrorMessage(error))
          expect(message, `${locale} ${error}`).not.toMatch(/\.\)\.?/)
          expect(message, `${locale} ${error}`).not.toMatch(/\(\p{Lu}/u)
          expect(message, `${locale} ${error}`).not.toMatch(/\.\s*\./)
        }
      }
    }
  })

  // T0016-MKT-1 : un pack arrêté sans erreur à expliquer (droits d'édition perdus, refus de
  // l'utilisateur) n'est jamais annoncé comme un succès : les modules restants sont comptés.
  it('interrompu (« cancelled ») : interruption et modules restants annoncés, en information', () => {
    const planned = ['rdap_ip', 'ipwhois_geo', 'gleif_lei']
    const after = { installed: ['rdap_ip'], failed: [{ slug: 'ipwhois_geo', error: 'cancelled' as const }], stopped: true }
    expect(marketPackToast('IP', after, nameOf, planned)).toEqual({
      message: '« IP » : 1 module installé. « IP » : installation interrompue, 2 modules non installés.',
      kind: 'info'
    })
    // Rien d'installé : l'interruption seule, jamais le silence.
    expect(marketPackToast('IP', { installed: [], failed: [{ slug: 'rdap_ip', error: 'cancelled' }], stopped: true }, nameOf, planned)).toEqual({
      message: '« IP » : installation interrompue, 3 modules non installés.',
      kind: 'info'
    })
    // Plan inconnu : 1 au moins (le module de l'arrêt), au singulier.
    expect(marketPackToast('IP', after)?.message).toBe('« IP » : 1 module installé. « IP » : installation interrompue, 1 module non installé.')
    // Un échec annoncé avant l'arrêt : erreur, et il n'est pas recompté dans les restants.
    const mixed = marketPackToast(
      'IP',
      { installed: [], failed: [{ slug: 'rdap_ip', error: 'slug-conflict' }, { slug: 'ipwhois_geo', error: 'cancelled' }], stopped: true },
      nameOf,
      planned
    )
    expect(mixed?.kind).toBe('error')
    expect(mixed?.message).toBe(
      `${t('packs.market.installFailed', { name: '«rdap_ip»', reason: t('modules.market.error.slug-conflict') })} « IP » : installation interrompue, 2 modules non installés.`
    )
    // « declined » (refus dans un dialogue natif) : même bilan honnête.
    expect(marketPackToast('IP', { installed: [], failed: [{ slug: 'ipwhois_geo', error: 'declined' }], stopped: true }, nameOf, planned)?.kind).toBe('info')
    // Jamais un succès, quelle que soit la place de l'arrêt.
    for (let at = 0; at < planned.length; at++) {
      const toast = marketPackToast(
        'IP',
        { installed: planned.slice(0, at), failed: [{ slug: planned[at], error: 'cancelled' }], stopped: true },
        nameOf,
        planned
      )
      expect(toast?.kind, String(at)).toBe('info')
      expect(toast?.message, String(at)).toContain(tn('packs.market.installInterrupted', planned.length - at, { pack: 'IP' }))
    }
  })

  it('interrompu, en anglais et en polonais (pluriels)', () => {
    const result: MarketPackResult = { installed: ['rdap_ip'], failed: [{ slug: 'ipwhois_geo', error: 'cancelled' }], stopped: true }
    setLocale('en')
    expect(marketPackToast('IP', result, undefined, ['rdap_ip', 'ipwhois_geo', 'gleif_lei'])?.message).toBe(
      '“IP”: 1 module installed. “IP”: installation interrupted, 2 modules not installed.'
    )
    expect(marketPackToast('IP', result, undefined, ['rdap_ip', 'ipwhois_geo'])?.message).toBe(
      '“IP”: 1 module installed. “IP”: installation interrupted, 1 module not installed.'
    )
    setLocale('pl')
    expect(marketPackToast('IP', result, undefined, ['rdap_ip', 'ipwhois_geo', 'gleif_lei'])?.message).toBe(
      '„IP”: zainstalowano 1 moduł. „IP”: instalacja przerwana, niezainstalowane moduły: 2.'
    )
  })

  it('la fenêtre passe le plan du pack au bilan (modules restants)', () => {
    const dialog = readFileSync(join(SRC, 'MarketDialog.tsx'), 'utf8')
    expect(dialog).toContain('marketPackToast(marketSectionTitle(id), result, nameOf, plan.slugs)')
    expect(dialog).toContain('installMany(plan.slugs, id)')
  })

  it('pluriel polonais', () => {
    setLocale('pl')
    expect(marketPackToast('IP', { installed: ['a', 'b'], failed: [], stopped: false })?.message).toBe(
      pl['packs.market.installDone.few'].replace('{pack}', 'IP').replace('{count}', '2')
    )
  })
})

describe('badges « Jamais essayé en réel » et « À cocher vous-même »', () => {
  const items = realItems()
  const NEVER = fr['packs.badge.neverTried']
  const OPT = fr['packs.market.optIn']

  // E1 (T-0021, 10/12/2026) : plus aucun module ne porte le badge (NEVER_TRIED_LIVE_MODULES est
  // vide). Le mécanisme est essayé en y mettant deux slugs le temps du test.
  it('les 4 modules D12 sont au catalogue et n’ont plus le badge « Jamais essayé en réel »', () => {
    expect([...NEVER_TRIED_LIVE_MODULES]).toEqual([])
    for (const slug of ['company_registries', 'domain_footprint', 'email_footprint', 'ip_network_report']) {
      expect(moduleItem(items, slug).module, slug).not.toBeNull()
    }
    for (const item of items) {
      expect(item.neverTried, item.id).toBe(false)
      expect(cardHtml(item).includes(NEVER), item.id).toBe(false)
      expect(details(item).includes(NEVER), item.id).toBe(false)
      expect(marketCardLabel(item).includes(NEVER), item.id).toBe(false)
    }
  })

  it('le badge reste disponible : sur la fiche et dans les détails du module concerné, nulle part ailleurs', () => {
    const set = NEVER_TRIED_LIVE_MODULES as Set<string>
    set.add('email_footprint')
    set.add('domain_footprint')
    try {
      const marked = realItems()
      for (const item of marked) {
        const expected = item.module !== null && NEVER_TRIED_LIVE_MODULES.has(item.slug)
        expect(item.neverTried, item.id).toBe(expected)
        expect(cardHtml(item).includes(NEVER), item.id).toBe(expected)
        expect(details(item).includes(NEVER), item.id).toBe(expected)
        expect(marketCardLabel(item).includes(NEVER), item.id).toBe(expected)
      }
      // Style des avertissements (bd-modbadge--warn), sens en infobulle et dans les détails.
      const card = cardHtml(moduleItem(marked, 'email_footprint'))
      expect(card).toContain(`<span class="bd-modbadge bd-modbadge--warn" title="${html(fr['packs.badge.neverTriedHint'])}">${NEVER}</span>`)
      expect(details(moduleItem(marked, 'domain_footprint'))).toContain(html(fr['packs.badge.neverTriedHint']))
    } finally {
      set.delete('email_footprint')
      set.delete('domain_footprint')
    }
  })

  it('« À cocher vous-même » sur les 7 modules de la liste, qui gardent leur bouton Installer', () => {
    expect(OPT_IN_MODULES.size).toBe(7)
    for (const item of items) {
      const expected = item.module !== null && OPT_IN_MODULES.has(item.slug)
      expect(item.optIn, item.id).toBe(expected)
      expect(cardHtml(item).includes('bd-marketbadge--optin'), item.id).toBe(expected)
      expect(marketCardLabel(item).includes(OPT), item.id).toBe(expected)
      if (expected) expect(marketItemPlan(item, CTX).primary, item.id).toBe('install')
    }
    expect(details(moduleItem(items, 'npm_maintainer'))).toContain(html(fr['packs.market.optInHint']))
    expect(details(moduleItem(items, 'npm_maintainer'))).toContain('bd-marketbadge--optin')
  })

  // T16-TXT-3 : « Add it yourself » / « Do dodania samodzielnie » est une consigne : sans objet
  // une fois le module là. Badge, nom lu et explication suivent la même règle (état 'available').
  it('installé ou à mettre à jour : plus de badge ni d’explication « à cocher vous-même »', () => {
    const later = realItems({ records: [record('npm_maintainer', '9.0.0'), record('ip_network_report', '0.0.1')] })
    const installed = moduleItem(later, 'npm_maintainer')
    const update = moduleItem(later, 'ip_network_report')
    expect(installed.module?.state).toBe('installed')
    expect(update.module?.state).toBe('update')
    for (const item of [installed, update]) {
      // Propriété du module inchangée : seul l'affichage suit l'état.
      expect(item.optIn, item.id).toBe(true)
      expect(marketShowsOptIn(item), item.id).toBe(false)
      expect(cardHtml(item), item.id).not.toContain('bd-marketbadge--optin')
      expect(details(item), item.id).not.toContain('bd-marketbadge--optin')
      expect(details(item), item.id).not.toContain(html(fr['packs.market.optInHint']))
      expect(marketCardLabel(item), item.id).not.toContain(OPT)
      expect(marketItemPlan(item, CTX).hints, item.id).not.toContain('packs.market.optInHint')
    }
    for (const locale of ['en', 'pl'] as const) {
      setLocale(locale)
      const label = (locale === 'en' ? en : pl)['packs.market.optIn']
      expect(marketCardLabel(installed), locale).not.toContain(label)
      expect(cardHtml(installed), locale).not.toContain(label)
      expect(marketCardLabel(moduleItem(items, 'npm_maintainer')), locale).toContain(label)
    }
    setLocale('fr')
    // Disponible : badge, nom lu et explication.
    const available = moduleItem(later, 'company_registries')
    expect(marketShowsOptIn(available)).toBe(true)
    expect(marketItemPlan(available, CTX).hints).toContain('packs.market.optInHint')
  })

  it('module personnel du même slug : aucun badge', () => {
    const personal = moduleItem(realItems({ userDirs: ['domain_footprint'] }), 'domain_footprint')
    expect(cardHtml(personal)).not.toContain(NEVER)
    expect(cardHtml(personal)).not.toContain('bd-marketbadge--optin')
  })
})

describe('détails : notice, licences, packs, hors ligne', () => {
  const items = realItems()

  it('marketShowsNotice : add-on, module du Market, livré avec notice ; jamais un personnel', () => {
    expect(marketShowsNotice(byId(items, 'addon:sherlock'))).toBe(true)
    expect(marketShowsNotice(moduleItem(items, 'rdap_ip'))).toBe(true)
    expect(marketShowsNotice(moduleItem(items, 'github_profile'))).toBe(true)
    const bare = moduleItem(items, 'github_profile')
    expect(marketShowsNotice({ ...bare, module: { ...(bare.module as MarketModuleItem), notice: null } })).toBe(false)
    expect(marketShowsNotice(moduleItem(realItems({ userDirs: ['mon_module'] }), 'mon_module'))).toBe(false)
  })

  it('notice affichée pour un module livré fusionné (github_profile, dns_records)', () => {
    for (const slug of ['github_profile', 'dns_records']) {
      const item = moduleItem(items, slug)
      const notice = INDEX.included.find((e) => e.slug === slug)?.notice
      expect(notice, slug).toBeDefined()
      const page = details(item)
      expect(page, slug).toContain('bd-market__notice')
      expect(page, slug).toContain(html(marketText(notice!, 'fr')))
      expect(page, slug).toContain(fr['modules.market.legalNotice'])
      expect(page, slug).not.toContain(fr['packs.market.noticeEnglish'])
    }
  })

  it('polonais : notice anglaise des livrés, signalée « (texte en anglais) »', () => {
    setLocale('pl')
    const item = moduleItem(realItems({ locale: 'pl' }), 'github_profile')
    expect(marketNoticeInEnglish(item, 'pl')).toBe(true)
    expect(marketNoticeInEnglish(item, 'fr')).toBe(false)
    const page = details(item)
    expect(page).toContain(html(INDEX.included.find((e) => e.slug === 'github_profile')!.notice!.en))
    expect(page).toContain(pl['packs.market.noticeEnglish'])
    // Module du Market : notice polonaise dans l'index, pas de mention.
    expect(marketNoticeInEnglish(moduleItem(realItems({ locale: 'pl' }), 'rdap_ip'), 'pl')).toBe(false)
  })

  it('username_sites : licence du code, licence des données et source (WhatsMyName)', () => {
    const item = moduleItem(items, 'username_sites')
    expect(marketLicenseRows(item)).toEqual([
      { label: 'packs.market.codeLicense', value: 'MIT' },
      { label: 'packs.market.dataLicense', value: 'CC-BY-SA-4.0' }
    ])
    const page = details(item)
    for (const text of ['MIT', 'CC-BY-SA-4.0', 'WhatsMyName', fr['packs.market.codeLicense'], fr['packs.market.dataLicense'], fr['packs.market.dataSource']]) {
      expect(page, text).toContain(text)
    }
    expect(marketDataSource(item, 'en')).toContain('WhatsMyName')
  })

  it('github_profile : « Licence » seule, aucune source de données', () => {
    const item = moduleItem(items, 'github_profile')
    expect(marketLicenseRows(item)).toEqual([{ label: 'modules.addons.license', value: 'MIT' }])
    const page = details(item)
    expect(page).toContain(`<dt>${fr['modules.addons.license']}</dt>`)
    expect(page).not.toContain(fr['packs.market.codeLicense'])
    expect(page).not.toContain(fr['packs.market.dataSource'])
    expect(marketDataSource(item, 'fr')).toBe('')
  })

  it('ligne « Packs : … » : tous les packs qui listent le module ; aucune pour un personnel', () => {
    const dns = moduleItem(items, 'dns_records')
    expect(dns.packs).toEqual(['email', 'domain'])
    expect(marketPacksLine(dns)).toBe(`${fr['packs.name.email']}, ${fr['packs.name.domain']}`)
    expect(details(dns)).toContain(`<dt>${fr['packs.market.packsFact']}</dt><dd>${marketPacksLine(dns)}</dd>`)
    expect(marketPacksLine(byId(items, 'addon:holehe'))).toBe(fr['packs.name.email'])
    const personal = moduleItem(realItems({ userDirs: ['mon_module'] }), 'mon_module')
    expect(details(personal)).not.toContain(`<dt>${fr['packs.market.packsFact']}</dt>`)
  })

  it('module livré hors ligne : ligne « hors ligne » à la place de « Contacte : github.com »', () => {
    for (const slug of ['phone_parse', 'disposable_email']) {
      const item = moduleItem(items, slug)
      expect(marketShowsOfflineLine(item), slug).toBe(true)
      const page = details(item)
      expect(page, slug).toContain('bd-market__offline')
      expect(page, slug).toContain(html(fr['modules.opsec.offlineLine']))
      expect(page, slug).not.toContain('github.com</li>')
      expect(page, slug).not.toContain(fr['modules.market.domainsTitle'])
      expect(page, slug).not.toContain('bd-market__opsec')
    }
    const dns = details(moduleItem(items, 'dns_records'))
    expect(dns).not.toContain('bd-market__offline')
    expect(dns).toContain(fr['modules.market.domainsTitle'])
  })

  it('jamais pour un module personnel, même déclaré hors ligne', () => {
    const base = moduleItem(realItems({ userDirs: ['perso'] }), 'perso')
    const personal: MarketItem = {
      ...base,
      module: { ...(base.module as MarketModuleItem), offline: true, domains: ['exemple.org'] }
    }
    expect(marketShowsOfflineLine(personal)).toBe(false)
    expect(details(personal)).not.toContain('bd-market__offline')
  })

  it('add-on installé : « Prêt » cite le menu des packs (Modules ▸ Outils externes)', () => {
    const ready = { ...byId(items, 'addon:holehe') }
    ready.addon = { ...(ready.addon as AddonInfo), state: 'installed', consent: true, installedVersion: '1.0.0' }
    ready.state = 'installed'
    const page = details(ready)
    expect(page).toContain(html(t('packs.addons.ready', { modules: t('modules.menu.title'), tools: t('packs.menu.externalTools') })))
    const source = readFileSync(join(SRC, 'MarketDetails.tsx'), 'utf8')
    expect(source).toContain("'packs.addons.ready'")
    expect(source).not.toContain("'modules.addons.ready'")
  })
})

describe('noms : traduits pour un module livré, ceux de l’index pour le Market', () => {
  it('les 15 livrés dans les trois langues, les 13 du Market depuis l’index', () => {
    for (const locale of ['fr', 'en', 'pl'] as const) {
      const items = realItems({ locale, addons: false })
      for (const entry of INDEX.included) expect(moduleItem(items, entry.slug).name, `${locale} ${entry.slug}`).toBe(MODULE_NAMES[entry.slug][locale])
      for (const entry of INDEX.modules) expect(moduleItem(items, entry.slug).name, `${locale} ${entry.slug}`).toBe(marketText(entry.name, locale))
    }
  })

  it('recherche : un nom anglais ou un ancien nom retrouve le module livré en interface française', () => {
    const items = realItems()
    expect(searchMarketItems(items, 'DNS records').map((i) => i.slug)).toContain('dns_records')
    // Ancien nom du manifeste (previousNames).
    expect(searchMarketItems(items, 'Google Public DNS JSON').map((i) => i.slug)).toEqual(['dns_records'])
    // Module personnel du slug d'un module du Market : jamais les noms de la table.
    expect(searchMarketItems(realItems({ addons: false }), 'titulaire').map((i) => i.slug)).toContain('rdap_ip')
    const personal = realItems({ userDirs: ['rdap_ip'], addons: false })
    expect(moduleItem(personal, 'rdap_ip').module?.source).toBe('personal')
    expect(searchMarketItems(personal, 'titulaire').map((i) => i.slug)).not.toContain('rdap_ip')
  })
})

describe('clavier : flèches d’une section à l’autre (marketGridMove)', () => {
  // Section A : deux colonnes, dernière rangée incomplète ; section B en dessous.
  const rects = [
    { top: 0, left: 0 },
    { top: 0, left: 300 },
    { top: 150, left: 0 },
    { top: 400, left: 0 },
    { top: 401, left: 300 },
    { top: 550, left: 0 },
    { top: 550, left: 300 }
  ]

  it('↓ / ↑ : rangée suivante ou précédente, même dans une autre section, colonne la plus proche', () => {
    expect(marketGridMove(rects, 0, 'ArrowDown')).toBe(2)
    expect(marketGridMove(rects, 1, 'ArrowDown')).toBe(2)
    expect(marketGridMove(rects, 2, 'ArrowDown')).toBe(3)
    expect(marketGridMove(rects, 4, 'ArrowDown')).toBe(6)
    expect(marketGridMove(rects, 3, 'ArrowUp')).toBe(2)
    expect(marketGridMove(rects, 4, 'ArrowUp')).toBe(2)
    expect(marketGridMove(rects, 6, 'ArrowUp')).toBe(4)
    // Bords : rien ne bouge.
    expect(marketGridMove(rects, 6, 'ArrowDown')).toBe(6)
    expect(marketGridMove(rects, 1, 'ArrowUp')).toBe(1)
  })

  it('← / → : fiche précédente ou suivante, d’une section à l’autre ; Début et Fin', () => {
    expect(marketGridMove(rects, 2, 'ArrowRight')).toBe(3)
    expect(marketGridMove(rects, 3, 'ArrowLeft')).toBe(2)
    expect(marketGridMove(rects, 0, 'ArrowLeft')).toBe(0)
    expect(marketGridMove(rects, 6, 'ArrowRight')).toBe(6)
    expect(marketGridMove(rects, 4, 'Home')).toBe(0)
    expect(marketGridMove(rects, 0, 'End')).toBe(6)
  })

  it('autre touche ou index invalide : null', () => {
    for (const key of ['Enter', ' ', 'Tab', 'a']) expect(marketGridMove(rects, 0, key)).toBeNull()
    expect(marketGridMove(rects, 7, 'ArrowDown')).toBeNull()
    expect(marketGridMove(rects, -1, 'ArrowDown')).toBeNull()
    expect(marketGridMove([], 0, 'Home')).toBeNull()
  })
})

describe('grille rendue (MarketGrid)', () => {
  const items = realItems()

  it('une section par pack, titrée ; chaque fiche une seule fois ; un compteur unique', () => {
    const page = gridHtml(items)
    expect(count(page, '<section class="bd-market__pack"')).toBe(PACK_IDS.length)
    for (const id of PACK_IDS) expect(page).toContain(`aria-labelledby="bd-market-pack-${id}"`)
    expect(page.indexOf(fr['packs.name.pseudo'])).toBeLessThan(page.indexOf(fr['packs.name.places']))
    const ids = [...page.matchAll(/data-market-id="([^"]+)"/g)].map((m) => m[1])
    expect(ids.length).toBe(items.length)
    expect(new Set(ids).size).toBe(ids.length)
    expect(count(page, 'bd-market__count')).toBe(1)
    expect(count(page, 'class="bd-market__groups"')).toBe(1)
  })

  it('bouton « Installer le pack (2) » sur IP, Entreprises et Lieux, avec la phrase qui l’explique', () => {
    const page = gridHtml(items)
    expect(count(page, `${fr['packs.market.installPack']} (2)`)).toBe(3)
    expect(count(page, html(t('packs.market.installPackHint', { optin: fr['packs.market.optIn'] })))).toBe(3)
    expect(page).toContain('aria-describedby="bd-market-pack-ip-hint"')
    expect(gridHtml(items, { ...CTX, canEdit: false })).not.toContain(fr['packs.market.installPack'])
  })

  it('pendant l’installation : bouton focalisable (aria-disabled), suivi annoncé ; les autres désactivés', () => {
    const progress = t('packs.market.installProgress', { index: 1, total: 2, name: 'RDAP' })
    const page = gridHtml(items, { ...CTX, packBusy: 'ip' }, progress)
    const ipButton = /<button[^>]*aria-describedby="bd-market-pack-ip-hint"[^>]*>/.exec(page)?.[0] ?? ''
    expect(ipButton).toContain('aria-disabled="true"')
    expect(ipButton).not.toMatch(/\sdisabled=""/)
    const companyButton = /<button[^>]*aria-describedby="bd-market-pack-company-hint"[^>]*>/.exec(page)?.[0] ?? ''
    expect(companyButton).toMatch(/\sdisabled=""/)
    expect(page).toContain(`<p class="bd-market__packstatus" role="status">${html(progress)}</p>`)
  })

  // T0016-MKT-2 : en fenêtre basse, la phrase d'un pack n'est plus perdue (ellipse sur une
  // ligne, sans infobulle) : 2 lignes au plus, et la phrase entière en infobulle.
  it('phrase de chaque pack : infobulle avec le texte entier ; 2 lignes au plus en fenêtre basse', () => {
    const page = gridHtml(items)
    for (const id of PACK_IDS) {
      const text = html(fr[`packs.desc.${id}` as MessageKey])
      expect(page, id).toContain(`<p class="bd-market__packdesc" title="${text}">${text}</p>`)
    }
    const css = readFileSync(join(SRC, 'market.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const start = css.indexOf('@media (max-height: 700px) {')
    expect(start).toBeGreaterThan(-1)
    const short = css.slice(start, css.indexOf('@media', start + 1))
    const rule = /\.bd-market__packdesc\s*\{([^}]*)\}/.exec(short)?.[1] ?? ''
    expect(rule).toMatch(/-webkit-line-clamp:\s*2/)
    expect(rule).toMatch(/-webkit-box-orient:\s*vertical/)
    expect(rule).toMatch(/display:\s*-webkit-box/)
    expect(rule).not.toMatch(/nowrap|ellipsis/)
  })
})

describe('textes du Market rangé par packs', () => {
  it('chaque clé packs.* employée par la zone Market existe en fr, en et pl', () => {
    const used = new Set<string>()
    for (const file of ['marketUi.ts', 'MarketGrid.tsx', 'MarketCard.tsx', 'MarketDetails.tsx', 'MarketDialog.tsx']) {
      for (const match of readFileSync(join(SRC, file), 'utf8').matchAll(/'(packs\.[a-zA-Z.]+)'/g)) used.add(match[1])
    }
    expect(used.size).toBeGreaterThan(10)
    // Clés à pluriel (tn) : citées sans suffixe dans le code.
    const plural = ['packs.market.installDone', 'packs.market.installInterrupted']
    for (const key of plural) expect(used.has(key), key).toBe(true)
    for (const key of used) {
      const keys = plural.includes(key) ? ['one', 'few', 'many'].map((s) => `${key}.${s}`) : [key]
      for (const k of keys) for (const dict of [fr, en, pl] as Array<Record<string, string>>) expect(Object.hasOwn(dict, k), k).toBe(true)
    }
    for (const id of PACK_IDS) {
      expect(marketSectionTitle(id)).toBe(fr[`packs.name.${id}` as MessageKey])
      expect(marketSectionTitle(id)).not.toContain('packs.')
    }
  })
})
