/**
 * v2.0 (T-0017, L9) — écran 4 de l'assistant « Outils externes (facultatif) » :
 * components/onboarding/onboardingAddons.ts (lignes, textes, file d'installation, bilan) et la
 * vue pure AddonsStepView (rendu statique, react-dom/server).
 *  - Lignes : add-ons des packs cochés (bilan de l'écran 2, sinon état réel), ordre de la table ;
 *    Holehe toujours « Intrusif » avec la phrase neuve de l'assistant ; états ; taille ; plage de
 *    Python identique à formatPythonRange du main ; aucune case cochée d'office.
 *  - File : une installation à la fois (la suivante attend la fin de la précédente), un refus de
 *    consentement ou de Python passe au suivant, « Annuler », 'cancelled', 'network-disabled', la
 *    perte des droits ou le « 100 % local » arrêtent ; une deuxième file est refusée ; fermer
 *    l'assistant n'arrête rien.
 *  - Rendu : trois langues, aucune case cochée, chaque case dans son label, Holehe, journal
 *    pendant l'installation, refus de Python en clair, « 100 % local », aucun add-on.
 * Le pont preload est simulé (window.cosint) ; aucun réseau.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADDON_CATALOG,
  ADDON_IDS,
  addonById,
  type AddonId,
  type AddonInfo,
  type AddonInstallResult
} from '@shared/addonCatalog'
import { DEFAULT_SELECTION, MODULE_PACKS, packAddons, planPacks, type PackSelection } from '@shared/modulePacks'
import { formatPythonRange } from '../src/main/cosintCli'
import { formatAddonSize, riskHint } from '@/components/modules/addons/addonUi'
import { AddonsStepView, type AddonsStepViewProps } from '@/components/onboarding/AddonsStep'
import {
  INITIAL_ADDON_CHECKS,
  addonOutcome,
  addonProgressText,
  addonPythonRange,
  addonRowGroups,
  addonStepIds,
  addonStepRows,
  addonsRecap,
  addonsToInstall,
  cancelAddons,
  foundPythonVersion,
  installAddons,
  pythonRangeText,
  type AddonStepSource
} from '@/components/onboarding/onboardingAddons'
import { getLocale, setLocale, t, type Locale } from '@/i18n'
import { useAddons, type AddonOp } from '@/store/addons'
import { useMarket } from '@/store/market'
import { useOnboarding, type AddonRun, type PacksApplyResult } from '@/store/onboarding'
import { useSettings } from '@/store/settings'

const ROOT = join(__dirname, '..')
const LANGS: readonly Locale[] = ['fr', 'en', 'pl']
/** Add-ons des choix par défaut (Pseudos, E-mail, Téléphone, Domaines), ordre de la table. */
const DEFAULT_ADDONS: readonly AddonId[] = ['sherlock', 'maigret', 'instaloader', 'holehe', 'subfinder', 'dnstwist', 'theharvester']

/** État d'un add-on tel que le main le décrit (catalogue + champs donnés). */
function info(id: AddonId, extra: Partial<AddonInfo> = {}): AddonInfo {
  const entry = addonById(id)
  if (entry === null) throw new Error(id)
  return {
    id,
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
    unmaintained: false,
    state: 'absent',
    sizeBytes: null,
    consent: false,
    installing: false,
    running: false,
    problem: null,
    ...extra
  }
}

function op(extra: Partial<AddonOp> = {}): AddonOp {
  return { installing: false, log: [], error: null, detail: null, ...extra }
}

function applied(selection: PackSelection, extra: Partial<PacksApplyResult> = {}): PacksApplyResult {
  return {
    error: null,
    packs: [...selection.packs],
    optIns: [...selection.optIns],
    installed: [],
    failed: [],
    notAttempted: [],
    enabled: [],
    disabled: [],
    skipped: [],
    addons: planPacks(selection, { states: {}, disabled: [] }).addons,
    stopped: false,
    ...extra
  }
}

function source(extra: Partial<AddonStepSource> = {}): AddonStepSource {
  return { lastApply: null, packsDraft: null, marketModules: [], disabledModules: [], ...extra }
}

function run(extra: Partial<AddonRun> = {}): AddonRun {
  return { ids: [], current: null, results: [], stopRequested: false, finished: false, stopped: false, ...extra }
}

/** Texte du HTML rendu, entités usuelles décodées. */
function unescapeHtml(html: string): string {
  return html
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

afterEach(() => {
  setLocale('fr')
  vi.unstubAllGlobals()
})

// ─────────────────────────────────────────────────────────────────────
// Quels add-ons
// ─────────────────────────────────────────────────────────────────────

describe('écran 4 : add-ons des packs cochés', () => {
  it('choix par défaut : les 7 add-ons, dans l’ordre de la table (ExifTool absent)', () => {
    expect(packAddons(DEFAULT_SELECTION)).toEqual(DEFAULT_ADDONS)
    expect(addonStepIds(source({ lastApply: applied(DEFAULT_SELECTION) }))).toEqual(DEFAULT_ADDONS)
  })

  it('le bilan réussi de l’écran 2 l’emporte (= planPacks(...).addons)', () => {
    const places: PackSelection = { packs: ['places'], optIns: [] }
    expect(addonStepIds(source({ lastApply: applied(places) }))).toEqual(['exiftool'])
    for (const pack of ['phone', 'ip', 'company', 'person'] as const) {
      expect(addonStepIds(source({ lastApply: applied({ packs: [pack], optIns: [] }) })), pack).toEqual([])
    }
  })

  it('sans bilan réussi : la sélection qui décrit l’état réel (liste du Market, sinon la base du brouillon)', () => {
    // Poste neuf : tous les modules livrés actifs = DEFAULT_SELECTION.
    const marketModules = MODULE_PACKS.flatMap((p) => p.bundled).map((slug) => ({ slug, state: 'included' as const }))
    const refused = applied(DEFAULT_SELECTION, { error: 'busy' })
    expect(addonStepIds(source({ lastApply: refused, marketModules }))).toEqual(DEFAULT_ADDONS)
    // Brouillon non appliqué : ses cases ne comptent pas, seule sa base (l'état réel).
    const packsDraft = { baseline: { packs: ['domain'], optIns: [] }, selection: { packs: ['places'], optIns: [] } } as const
    expect(addonStepIds(source({ packsDraft }))).toEqual(['subfinder', 'dnstwist', 'theharvester'])
    expect(addonStepIds(source())).toEqual([])
  })

  it('un identifiant inconnu ou répété du bilan est écarté', () => {
    const forged = applied(DEFAULT_SELECTION, { addons: ['holehe', 'phoneinfoga', 'holehe'] as unknown as AddonId[] })
    expect(addonStepIds(source({ lastApply: forged }))).toEqual(['holehe'])
  })
})

// ─────────────────────────────────────────────────────────────────────
// Lignes
// ─────────────────────────────────────────────────────────────────────

describe('écran 4 : lignes', () => {
  it('Holehe est toujours « Intrusif », avec la phrase neuve (pas celle du mot de passe), dans les 3 langues', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const variants = [
        addonStepRows(['holehe'], [], {}, lang, false),
        addonStepRows(['holehe'], [info('holehe', { risk: 'passive' })], {}, lang, true)
      ]
      for (const [row] of variants) {
        expect(row.risk, lang).toBe('intrusive')
        expect(row.riskName, lang).toBe(t('modules.addons.risk.intrusive'))
        expect(row.riskText, lang).toBe(t('onboarding.addons.intrusiveHint'))
        expect(row.riskText, lang).not.toBe(riskHint('intrusive'))
      }
    }
    setLocale('fr')
    expect(t('modules.addons.risk.intrusive')).toBe('Intrusif')
  })

  it('risque en toutes lettres et contacts du catalogue pour chaque add-on', () => {
    const ids = ADDON_CATALOG.map((e) => e.id)
    const rows = addonStepRows(ids, [], {}, 'fr', false)
    expect(rows.map((r) => r.id)).toEqual(ids)
    for (const row of rows) {
      const entry = addonById(row.id)
      expect(row.risk).toBe(entry?.risk)
      if (row.risk !== 'intrusive') expect(row.riskText).toBe(riskHint(row.risk))
      expect(row.contacts).toBe(t('modules.addons.contacts', { list: entry?.contacts.fr ?? '' }))
      expect(row.contacts.length).toBeGreaterThan(12)
    }
  })

  it('EA-1 : la phrase du téléchargement nomme chaque service que le catalogue contacte, 3 langues', () => {
    // Service nommé pour un hôte de téléchargement ; un hôte inconnu fait échouer le test, pour
    // obliger à revoir la phrase quand le catalogue change (miroirs suivis par redirection compris).
    const provider = (url: string): string => {
      const host = new URL(url).hostname
      if (host === 'github.com' || host === 'codeload.github.com') return 'GitHub'
      if (host === 'sourceforge.net') return 'SourceForge'
      throw new Error(`hôte de téléchargement absent de la phrase de l’écran 4 : ${host}`)
    }
    const providers = new Set<string>()
    for (const id of ADDON_IDS) {
      const entry = addonById(id)
      expect(entry, id).not.toBeNull()
      if (entry === null) continue
      const install = entry.install
      if (install.type === 'pip') {
        // pip ne lit que l'index PyPI ; une archive source épinglée vient de son hôte.
        providers.add('PyPI')
        if (install.source !== undefined) providers.add(provider(install.source.url))
      } else {
        for (const asset of Object.values(install.assets)) if (asset !== undefined) providers.add(provider(asset.url))
      }
    }
    // ExifTool se télécharge depuis SourceForge : c'est ce que l'ancienne phrase taisait.
    expect([...providers].sort()).toEqual(['GitHub', 'PyPI', 'SourceForge'])
    for (const lang of LANGS) {
      setLocale(lang)
      const sentence = t('onboarding.addons.download')
      for (const name of providers) expect(sentence, `${lang} ${name}`).toContain(name)
    }
  })

  it('états : à installer, à jour, à réparer, installé, en cours, bloqué, liste pas lue', () => {
    const rows = addonStepRows(
      ['sherlock', 'maigret', 'instaloader', 'holehe', 'subfinder', 'dnstwist', 'theharvester'],
      [
        info('sherlock'),
        info('maigret', { state: 'outdated', sizeBytes: 1024 * 1024 }),
        info('instaloader', { state: 'broken', sizeBytes: 1024 }),
        info('holehe', { state: 'installed', consent: true, sizeBytes: 30 * 1024 * 1024 }),
        info('subfinder', { problem: 'platform-unsupported' }),
        info('dnstwist', { installing: true })
      ],
      { theharvester: op({ installing: true }) },
      'fr',
      true
    )
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get('sherlock')).toMatchObject({ status: 'install', checkable: true, reason: null })
    expect(byId.get('maigret')).toMatchObject({ status: 'update', checkable: true })
    expect(byId.get('instaloader')).toMatchObject({ status: 'repair', checkable: true })
    expect(byId.get('holehe')).toMatchObject({ status: 'installed', checkable: false, needsConsent: false })
    expect(byId.get('subfinder')).toMatchObject({
      status: 'blocked',
      checkable: false,
      reason: 'modules.addons.problem.platform-unsupported'
    })
    expect(byId.get('dnstwist')).toMatchObject({ status: 'installing', checkable: false })
    expect(byId.get('theharvester')).toMatchObject({ status: 'installing', checkable: false })

    // Installé sans avis accepté : « installé », avec l'indice du Market.
    const [needs] = addonStepRows(['holehe'], [info('holehe', { state: 'installed', consent: false })], {}, 'fr', true)
    expect(needs).toMatchObject({ status: 'installed', needsConsent: true })
    // « 100 % local » vu par le main : bloqué, raison du mode.
    const [local] = addonStepRows(['sherlock'], [info('sherlock', { problem: 'network-disabled' })], {}, 'fr', true)
    expect(local).toMatchObject({ status: 'blocked', reason: 'modules.addons.problem.network-disabled2' })
    // Liste pas encore lue : rien de cochable ; lue sans l'add-on : bloqué.
    expect(addonStepRows(['sherlock'], [], {}, 'fr', false)[0]).toMatchObject({ status: 'loading', checkable: false })
    expect(addonStepRows(['sherlock'], [], {}, 'fr', true)[0]).toMatchObject({ status: 'blocked', checkable: false })
  })

  it('taille : approximative si absent, réelle si installé', () => {
    setLocale('fr')
    const [absent] = addonStepRows(['maigret'], [info('maigret')], {}, 'fr', true)
    expect(absent.sizeText).toBe('≈ 155 Mo')
    const bytes = 42 * 1024 * 1024
    const [installed] = addonStepRows(['maigret'], [info('maigret', { state: 'installed', sizeBytes: bytes })], {}, 'fr', true)
    expect(installed.sizeText).toBe(formatAddonSize(bytes))
  })

  it('plage de Python : celle du main pour chaque add-on pip, aucune pour un binaire', () => {
    for (const entry of ADDON_CATALOG) {
      const range = addonPythonRange(entry)
      if (entry.install.type === 'pip') {
        expect(range, entry.id).toBe(formatPythonRange(entry.install.python.min, entry.install.python.maxExclusive))
      } else {
        expect(range, entry.id).toBeNull()
      }
    }
    expect(addonPythonRange(addonById('theharvester') ?? ADDON_CATALOG[0])).toBe('3.14')
    expect(addonPythonRange(addonById('maigret') ?? ADDON_CATALOG[0])).toBe('3.11 – 3.14')
    expect(addonPythonRange(addonById('exiftool') ?? ADDON_CATALOG[0])).toBeNull()
    for (const [min, max] of [
      [[3, 11], null],
      [[3, 11], [4, 0]],
      [[3, 14], [3, 15]],
      [[3, 11], [3, 15]]
    ] as const) {
      expect(pythonRangeText(min, max)).toBe(formatPythonRange(min, max))
    }
  })

  it('aucune case cochée d’office ; seule une ligne cochée ET installable part dans la file', () => {
    expect(INITIAL_ADDON_CHECKS).toEqual([])
    const rows = addonStepRows(
      ['sherlock', 'holehe', 'subfinder'],
      [info('sherlock'), info('holehe', { state: 'installed', consent: true }), info('subfinder')],
      {},
      'fr',
      true
    )
    expect(addonsToInstall(INITIAL_ADDON_CHECKS, rows)).toEqual([])
    expect(addonsToInstall(['subfinder', 'holehe', 'sherlock', 'maigret'], rows)).toEqual(['sherlock', 'subfinder'])
  })

  it('lignes regroupées par pack, dans l’ordre', () => {
    const rows = addonStepRows(DEFAULT_ADDONS, [], {}, 'fr', false)
    expect(addonRowGroups(rows).map((g) => [g.pack, g.rows.map((r) => r.id)])).toEqual([
      ['pseudo', ['sherlock', 'maigret', 'instaloader']],
      ['email', ['holehe']],
      ['domain', ['subfinder', 'dnstwist', 'theharvester']]
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────
// Textes de bilan
// ─────────────────────────────────────────────────────────────────────

describe('écran 4 : bilans', () => {
  it('refus de la version de Python dit en clair (version trouvée et plage exigée), 3 langues', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const tooNew = addonOutcome({ id: 'maigret', error: 'python-too-new', detail: 'Python 3.15.0 ≠ 3.11 – 3.14' })
      expect(tooNew.tone).toBe('error')
      expect(tooNew.text).toBe(t('onboarding.addons.pythonRefused', { name: 'Maigret', detail: '3.15.0', range: '3.11 – 3.14' }))
      expect(tooNew.text).toContain('3.15.0')
      expect(tooNew.text).toContain('3.11 – 3.14')
      // theHarvester exige 3.14 : Python 3.13 arrive en « trop ancien », même traitement.
      const tooOld = addonOutcome({ id: 'theharvester', error: 'python-too-old', detail: 'Python 3.13.2 ≠ 3.14' })
      expect(tooOld.text).toBe(t('onboarding.addons.pythonRefused', { name: 'theHarvester', detail: '3.13.2', range: '3.14' }))
    }
  })

  it('aucun Python trouvé : message du Market puis la plage exigée', () => {
    setLocale('fr')
    const missing = addonOutcome({ id: 'sherlock', error: 'python-missing', detail: 'Python 3.11 – 3.14' })
    expect(missing.tone).toBe('error')
    expect(missing.text).toContain(t('modules.addons.installError.python-missing'))
    expect(missing.text).toContain(t('onboarding.addons.needsPython', { range: '3.11 – 3.14' }))
    expect(foundPythonVersion('Python 3.11 – 3.14')).toBeNull()
    expect(foundPythonVersion('Python 3.15.0 ≠ 3.11 – 3.14')).toBe('3.15.0')
    expect(foundPythonVersion(null)).toBeNull()
  })

  it('installé, refusé dans le dialogue, interrompu, autre erreur avec son détail', () => {
    setLocale('fr')
    expect(addonOutcome({ id: 'holehe', error: null, detail: null })).toMatchObject({
      tone: 'ok',
      text: t('modules.addons.installed', { name: 'Holehe' })
    })
    expect(addonOutcome({ id: 'holehe', error: 'consent-declined', detail: null })).toMatchObject({
      tone: 'neutral',
      text: t('onboarding.addons.declined', { name: 'Holehe' })
    })
    expect(addonOutcome({ id: 'holehe', error: 'cancelled', detail: null }).tone).toBe('neutral')
    const venv = addonOutcome({ id: 'dnstwist', error: 'venv-missing', detail: 'sudo apt install python3-venv' })
    expect(venv.tone).toBe('error')
    expect(venv.text).toContain(t('modules.addons.installError.venv-missing'))
    expect(venv.detail).toBe('sudo apt install python3-venv')
    // « 100 % local » : texte revu (T-0033).
    expect(addonOutcome({ id: 'dnstwist', error: 'network-disabled', detail: null }).text).toContain(
      t('modules.addons.installError.network-disabled2')
    )
  })

  it('progression « {name} ({index} sur {total}) »', () => {
    setLocale('fr')
    expect(addonProgressText(null)).toBeNull()
    const r = run({ ids: ['sherlock', 'holehe', 'subfinder'], current: 'holehe' })
    expect(addonProgressText(r)).toBe(t('onboarding.addons.progress', { name: 'Holehe', index: 2, total: 3 }))
    expect(addonProgressText({ ...r, finished: true })).toBeNull()
  })

  it('bilan pour l’écran 5 : installés, refusés, échecs, pas tentés (interrompu compris)', () => {
    expect(addonsRecap(null)).toEqual({ installed: [], declined: [], failed: [], notAttempted: [], running: false })
    const recap = addonsRecap(
      run({
        ids: ['sherlock', 'maigret', 'holehe', 'subfinder', 'dnstwist'],
        results: [
          { id: 'sherlock', error: null, detail: null },
          { id: 'maigret', error: 'python-too-new', detail: null },
          { id: 'holehe', error: 'consent-declined', detail: null },
          { id: 'subfinder', error: 'cancelled', detail: null }
        ],
        finished: true,
        stopped: true
      })
    )
    expect(recap).toEqual({
      installed: ['sherlock'],
      declined: ['holehe'],
      failed: ['maigret'],
      notAttempted: ['subfinder', 'dnstwist'],
      running: false
    })
    expect(addonsRecap(run({ ids: ['sherlock'] })).running).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────
// File d'installation
// ─────────────────────────────────────────────────────────────────────

interface FakeBridge {
  /** Ids demandés au main, dans l'ordre. */
  calls: string[]
  /** Réponse à donner à l'installation en attente de cet id. */
  answer: (id: string, result: AddonInstallResult) => void
  cancels: string[]
  install: ReturnType<typeof vi.fn>
}

/** Pont simulé : chaque installation attend sa réponse (answer). */
function stubBridge(): FakeBridge {
  const calls: string[] = []
  const cancels: string[] = []
  const waiting = new Map<string, (result: AddonInstallResult) => void>()
  const install = vi.fn(
    (id: string) =>
      new Promise<AddonInstallResult>((resolve) => {
        calls.push(id)
        waiting.set(id, resolve)
      })
  )
  vi.stubGlobal('window', {
    cosint: {
      addonsList: vi.fn(async () => []),
      addonsInstall: install,
      addonsCancelInstall: vi.fn(async (id: string) => {
        cancels.push(id)
        return true
      }),
      addonsRun: vi.fn(),
      onModuleEvent: vi.fn(() => () => undefined)
    }
  })
  return {
    calls,
    cancels,
    install,
    answer: (id, result) => {
      const resolve = waiting.get(id)
      if (!resolve) throw new Error(`aucune installation en attente pour ${id}`)
      waiting.delete(id)
      resolve(result)
    }
  }
}

/** Laisse passer les promesses en attente (aucune minuterie dans la chaîne). */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const ok = (id: AddonId): AddonInstallResult => ({ ok: true, info: info(id, { state: 'installed', consent: true }) })

describe('écran 4 : file d’installation', () => {
  beforeEach(() => {
    useOnboarding.setState({ addonRun: null, wizardOpen: true, step: 'addons' })
    useAddons.setState({ addons: [], ops: {}, loaded: false, loading: false })
    useMarket.setState({ canEdit: true, open: false })
    useSettings.setState({ networkMode: 'standard' })
  })

  it('une installation à la fois : la suivante attend la fin de la précédente ; un refus passe au suivant', async () => {
    const bridge = stubBridge()
    const done = installAddons(['sherlock', 'holehe', 'maigret'], 'en')
    await flush()
    expect(bridge.calls).toEqual(['sherlock'])
    expect(bridge.install).toHaveBeenCalledWith('sherlock', 'en')
    expect(useOnboarding.getState().addonRun).toMatchObject({ current: 'sherlock', finished: false })

    bridge.answer('sherlock', ok('sherlock'))
    await flush()
    expect(bridge.calls).toEqual(['sherlock', 'holehe'])
    bridge.answer('holehe', { ok: false, error: 'consent-declined' })
    await flush()
    expect(bridge.calls).toEqual(['sherlock', 'holehe', 'maigret'])
    bridge.answer('maigret', { ok: false, error: 'python-too-new', detail: 'Python 3.15.0 ≠ 3.11 – 3.14' })
    await done

    const state = useOnboarding.getState().addonRun
    expect(state).toMatchObject({ current: null, finished: true, stopped: false, stopRequested: false })
    expect(state?.results).toEqual([
      { id: 'sherlock', error: null, detail: null },
      { id: 'holehe', error: 'consent-declined', detail: null },
      { id: 'maigret', error: 'python-too-new', detail: 'Python 3.15.0 ≠ 3.11 – 3.14' }
    ])
    // Les erreurs restent aussi dans le store des add-ons (fiche du Market).
    expect(useAddons.getState().ops.maigret?.error).toBe('python-too-new')
  })

  it.each(['cancelled', 'network-disabled'] as const)('« %s » arrête la file', async (error) => {
    const bridge = stubBridge()
    const done = installAddons(['sherlock', 'holehe'], 'fr')
    await flush()
    bridge.answer('sherlock', { ok: false, error })
    await done
    expect(bridge.calls).toEqual(['sherlock'])
    expect(useOnboarding.getState().addonRun).toMatchObject({ finished: true, stopped: true })
    expect(addonsRecap(useOnboarding.getState().addonRun).notAttempted).toContain('holehe')
  })

  it('perte des droits d’édition ou passage en « 100 % local » : arrêt avant l’add-on suivant', async () => {
    for (const change of [
      () => useMarket.setState({ canEdit: false }),
      () => useSettings.setState({ networkMode: 'local' })
    ]) {
      useOnboarding.setState({ addonRun: null })
      useMarket.setState({ canEdit: true })
      useSettings.setState({ networkMode: 'standard' })
      const bridge = stubBridge()
      const done = installAddons(['sherlock', 'holehe'], 'fr')
      await flush()
      change()
      bridge.answer('sherlock', ok('sherlock'))
      await done
      expect(bridge.calls).toEqual(['sherlock'])
      expect(useOnboarding.getState().addonRun).toMatchObject({ finished: true, stopped: true })
    }
  })

  it('une deuxième file pendant la première est refusée ; une liste vide ne crée rien', async () => {
    const bridge = stubBridge()
    await installAddons([], 'fr')
    expect(useOnboarding.getState().addonRun).toBeNull()
    const done = installAddons(['sherlock'], 'fr')
    await flush()
    await installAddons(['holehe'], 'fr')
    expect(useOnboarding.getState().addonRun?.ids).toEqual(['sherlock'])
    bridge.answer('sherlock', ok('sherlock'))
    await done
    expect(bridge.calls).toEqual(['sherlock'])
  })

  it('« Annuler » arrête la file et interrompt l’add-on en cours ; rien après la fin', async () => {
    const bridge = stubBridge()
    const done = installAddons(['sherlock', 'holehe'], 'fr')
    await flush()
    cancelAddons()
    expect(useOnboarding.getState().addonRun?.stopRequested).toBe(true)
    await flush()
    expect(bridge.cancels).toEqual(['sherlock'])
    // Le main répond « annulé » (ou finit l'add-on) : l'add-on suivant n'est jamais lancé.
    bridge.answer('sherlock', ok('sherlock'))
    await done
    expect(bridge.calls).toEqual(['sherlock'])
    expect(useOnboarding.getState().addonRun).toMatchObject({ finished: true, stopped: true })
    cancelAddons()
    await flush()
    expect(bridge.cancels).toEqual(['sherlock'])
  })

  it('fermer l’assistant n’arrête pas la file', async () => {
    const bridge = stubBridge()
    const done = installAddons(['sherlock', 'holehe'], 'fr')
    await flush()
    useOnboarding.getState().closeWizard()
    bridge.answer('sherlock', ok('sherlock'))
    await flush()
    expect(bridge.calls).toEqual(['sherlock', 'holehe'])
    bridge.answer('holehe', ok('holehe'))
    await done
    expect(bridge.cancels).toEqual([])
    expect(addonsRecap(useOnboarding.getState().addonRun).installed).toEqual(['sherlock', 'holehe'])
  })

  it('add-on déjà en cours d’installation dans cette fenêtre : « busy », sans appel, et on continue', async () => {
    const bridge = stubBridge()
    useAddons.setState({ ops: { sherlock: op({ installing: true }) } })
    const done = installAddons(['sherlock', 'holehe'], 'fr')
    await flush()
    expect(bridge.calls).toEqual(['holehe'])
    bridge.answer('holehe', ok('holehe'))
    await done
    expect(useOnboarding.getState().addonRun?.results.map((r) => [r.id, r.error])).toEqual([
      ['sherlock', 'busy'],
      ['holehe', null]
    ])
  })

  it('échec du pont : « failed », la file continue et ne rejette jamais', async () => {
    const bridge = stubBridge()
    bridge.install.mockImplementationOnce((id: string) => {
      bridge.calls.push(id)
      return Promise.reject(new Error('ipc'))
    })
    const done = installAddons(['sherlock', 'holehe'], 'fr')
    await flush()
    bridge.answer('holehe', ok('holehe'))
    await expect(done).resolves.toBeUndefined()
    expect(useOnboarding.getState().addonRun?.results.map((r) => r.error)).toEqual(['failed', null])
  })

  it('sans pont : la file s’arrête aussitôt', async () => {
    await installAddons(['sherlock'], 'fr')
    expect(useOnboarding.getState().addonRun).toMatchObject({ finished: true, stopped: true, results: [] })
  })
})

// ─────────────────────────────────────────────────────────────────────
// Rendu (vue pure)
// ─────────────────────────────────────────────────────────────────────

function viewProps(extra: Partial<AddonsStepViewProps> = {}): AddonsStepViewProps {
  const rows = addonStepRows(DEFAULT_ADDONS, DEFAULT_ADDONS.map((id) => info(id)), {}, getLocale(), true)
  return {
    rows,
    checked: [],
    run: null,
    log: [],
    loaded: true,
    bridge: true,
    local: false,
    canEdit: true,
    onToggle: () => undefined,
    onInstall: () => undefined,
    onCancel: () => undefined,
    ...extra
  }
}

function render(props: AddonsStepViewProps): string {
  return renderToStaticMarkup(createElement(AddonsStepView, props))
}

/** Bloc <li> d'un add-on dans le HTML. */
function rowHtml(html: string, id: string): string {
  const start = html.indexOf(`data-addon="${id}"`)
  expect(start, id).toBeGreaterThan(-1)
  return html.slice(start, html.indexOf('</li>', start))
}

describe('écran 4 : rendu', () => {
  it('trois langues : textes de l’écran, aucune case cochée, chaque case dans son label', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const html = render(viewProps())
      const text = unescapeHtml(html)
      expect(text, lang).toContain(t('onboarding.addons.intro'))
      expect(text, lang).toContain(t('onboarding.addons.download'))
      expect(text, lang).toContain(t('onboarding.addons.install'))
      expect(text, lang).toContain(t('onboarding.addons.later'))
      expect(html, lang).not.toMatch(/\schecked=""/)
      expect(html.match(/type="checkbox"/g)?.length, lang).toBe(DEFAULT_ADDONS.length)
      expect(html.match(/<label class="ob-addons__check"><input type="checkbox"/g)?.length, lang).toBe(
        DEFAULT_ADDONS.length
      )
      // Bouton désactivé tant que rien n'est coché.
      expect(html, lang).toMatch(/data-ob="addonsInstall" disabled=""/)
      // Holehe : badge intrusif et phrase de l'assistant, visibles.
      const holehe = unescapeHtml(rowHtml(html, 'holehe'))
      expect(holehe, lang).toContain('bd-risk bd-risk--intrusive')
      expect(holehe, lang).toContain(t('modules.addons.risk.intrusive'))
      expect(holehe, lang).toContain(t('onboarding.addons.intrusiveHint'))
      // Plage de Python d'un add-on pip, taille, contacts.
      const maigret = unescapeHtml(rowHtml(html, 'maigret'))
      expect(maigret, lang).toContain(t('onboarding.addons.needsPython', { range: '3.11 – 3.14' }))
      expect(maigret, lang).toContain(t('modules.addons.approxSize', { n: 155 }))
      expect(unescapeHtml(rowHtml(html, 'subfinder')), lang).not.toContain(
        t('onboarding.addons.needsPython', { range: '' }).trim()
      )
    }
  })

  it('une case cochée active le bouton ; un add-on installé n’a pas de case', () => {
    setLocale('fr')
    const rows = addonStepRows(
      DEFAULT_ADDONS,
      DEFAULT_ADDONS.map((id) => (id === 'holehe' ? info(id, { state: 'installed', consent: true }) : info(id))),
      {},
      'fr',
      true
    )
    const html = render(viewProps({ rows, checked: ['sherlock'] }))
    expect(html).toMatch(/data-ob="addonsInstall">/)
    expect(rowHtml(html, 'sherlock')).toMatch(/checked=""/)
    expect(rowHtml(html, 'holehe')).not.toContain('type="checkbox"')
    expect(unescapeHtml(rowHtml(html, 'holehe'))).toContain(t('modules.addons.state.installed'))
  })

  it('pendant la file : progression, journal (role="log"), « Annuler », cases verrouillées', () => {
    setLocale('fr')
    const html = render(
      viewProps({
        run: run({ ids: ['sherlock', 'holehe'], current: 'sherlock' }),
        log: ['Collecting sherlock-project', 'Installing…']
      })
    )
    const text = unescapeHtml(html)
    expect(text).toContain(t('onboarding.addons.progress', { name: 'Sherlock', index: 1, total: 2 }))
    expect(html).toContain('role="log"')
    expect(text).toContain('Collecting sherlock-project')
    expect(html).toContain('data-ob="addonsCancel"')
    expect(html).not.toContain('data-ob="addonsInstall"')
    // Les cases montrent la file demandée, verrouillées.
    expect(rowHtml(html, 'sherlock')).toMatch(/<input type="checkbox"[^>]*\sdisabled=""[^>]*\schecked=""/)
    expect(rowHtml(html, 'maigret')).toMatch(/<input type="checkbox"[^>]*\sdisabled=""/)
    expect(rowHtml(html, 'maigret')).not.toMatch(/\schecked=""/)
  })

  it('après la file : bilans en clair, refus de Python compris ; arrêt annoncé', () => {
    setLocale('fr')
    const html = render(
      viewProps({
        run: run({
          ids: ['sherlock', 'maigret', 'holehe'],
          results: [
            { id: 'sherlock', error: null, detail: null },
            { id: 'maigret', error: 'python-too-new', detail: 'Python 3.15.0 ≠ 3.11 – 3.14' }
          ],
          finished: true,
          stopped: true
        })
      })
    )
    const text = unescapeHtml(html)
    expect(text).toContain(t('modules.addons.installed', { name: 'Sherlock' }))
    expect(text).toContain(t('onboarding.addons.pythonRefused', { name: 'Maigret', detail: '3.15.0', range: '3.11 – 3.14' }))
    expect(text).toContain(t('onboarding.addons.stopped'))
    expect(html).toContain('role="status"')
    expect(html).not.toContain('role="log"')
  })

  it('aucun add-on pour les packs choisis : la phrase dédiée, aucun bouton', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const html = render(viewProps({ rows: [] }))
      expect(unescapeHtml(html), lang).toContain(t('onboarding.addons.none'))
      expect(html, lang).not.toContain('data-ob="addonsInstall"')
      expect(html, lang).not.toContain('type="checkbox"')
    }
  })

  it('« 100 % local » : le message du mode, ni bouton d’installation ni case active', () => {
    setLocale('fr')
    const html = render(viewProps({ local: true }))
    expect(unescapeHtml(html)).toContain(t('onboarding.done.local'))
    expect(html).not.toContain('data-ob="addonsInstall"')
    expect(unescapeHtml(html)).not.toContain(t('onboarding.addons.download'))
    for (const match of html.matchAll(/<input type="checkbox"[^>]*>/g)) expect(match[0]).toContain('disabled=""')
  })

  it('sans pont ou sans droits : rien d’installable', () => {
    setLocale('fr')
    const noBridge = render(viewProps({ bridge: false, loaded: false }))
    expect(unescapeHtml(noBridge)).toContain(t('modules.unavailable'))
    expect(noBridge).toMatch(/data-ob="addonsInstall" disabled=""/)
    expect(render(viewProps({ canEdit: false, checked: ['sherlock'] }))).toMatch(/data-ob="addonsInstall" disabled=""/)
  })
})

// ─────────────────────────────────────────────────────────────────────
// Garde-fous de source
// ─────────────────────────────────────────────────────────────────────

describe('écran 4 : garde-fous de source', () => {
  const dir = join(ROOT, 'src', 'renderer', 'src', 'components', 'onboarding')
  const step = readFileSync(join(dir, 'AddonsStep.tsx'), 'utf8')
  const logic = readFileSync(join(dir, 'onboardingAddons.ts'), 'utf8')

  it('D26 : ni mode réseau, ni profil d’organisation, ni rappel OPSEC accepté', () => {
    for (const text of [step, logic]) {
      for (const name of ['setNetworkMode', 'setModeDraft', 'modulesSetNetworkAllowed', 'parseOrgProfile', 'acknowledgeOpsec']) {
        expect(text).not.toContain(name)
      }
    }
  })

  it('l’écran n’annule rien lui-même ; seul cancelAddons interrompt l’add-on en cours', () => {
    expect(step).not.toContain('cancelSetup(')
    expect(step).not.toContain('cancelInstall(')
    expect(logic).not.toContain('cancelSetup(')
    expect(logic.match(/cancelInstall\(/g)?.length).toBe(1)
    // L'écran passe toujours par la file (une à la fois), jamais par le store directement.
    expect(step).not.toMatch(/\.install\(/)
    expect(step).toContain('installAddons(')
  })

  it('aucune sonde de Python dans l’écran 4', () => {
    for (const text of [step, logic]) {
      expect(text).not.toMatch(/useModules|refreshStatus|modulesStatus/)
    }
  })
})
