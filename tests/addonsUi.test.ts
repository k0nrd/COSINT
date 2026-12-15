/**
 * § v2.0 — interface des add-ons : fonctions pures de components/modules/addons/addonUi
 * (fiche, clic droit, séparation add-ons / modules, octets d'image), store/addons,
 * et complétude des traductions pour chaque code d'erreur,
 * niveau de risque et état exposés par le main.
 */
import { describe, expect, it } from 'vitest'
import {
  ADDON_CATALOG,
  ADDON_LIMITS,
  ADDON_RISKS,
  addonById,
  type AddonInfo,
  type AddonInstallError,
  type AddonRunError,
  type AddonTargetError
} from '@shared/addonCatalog'
import { modulesForEntity, type ModuleInfo } from '@shared/cosintModules'
import {
  addonCardPlan,
  addonFileRunDisabledTitle,
  addonFileRunPlan,
  addonLang,
  addonMenuAction,
  addonMenuHint,
  addonMenuHintTitle,
  addonMenuItems,
  addonRunErrorMessage,
  addonText,
  dataUrlToBytes,
  entityCoverImageRef,
  formatAddonSize,
  installErrorMessage,
  pickExplicitAddon,
  progressSnippet,
  riskLabel,
  splitRunSlugs
} from '@/components/modules/addons/addonUi'
import { useAddons } from '@/store/addons'
import { setLocale, type MessageKey } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

setLocale('fr')

function info(id: string, extra: Partial<AddonInfo> = {}): AddonInfo {
  const entry = addonById(id)!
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
    problem: null,
    ...extra
  }
}

const READY = { state: 'installed', consent: true, installedVersion: '1' } as const

// Codes exposés par le main (src/shared/addons/types.ts) : chacun doit avoir un texte.
const INSTALL_ERRORS: AddonInstallError[] = [
  'invalid-request', 'unavailable', 'network-disabled', 'platform-unsupported', 'busy',
  'consent-declined', 'python-missing', 'python-too-old', 'python-too-new', 'venv-missing', 'lock-missing', 'lock-mismatch',
  'download-failed', 'download-too-large', 'hash-mismatch', 'unsafe-archive', 'no-wheel',
  'long-path', 'smoke-failed', 'cancelled', 'timeout', 'failed'
]
const RUN_ERRORS: AddonRunError[] = [
  'invalid-request', 'invalid-target', 'unavailable', 'network-disabled', 'platform-unsupported',
  'not-installed', 'outdated', 'consent-required', 'declined', 'busy', 'image-too-large',
  'image-unsupported', 'spawn-failed'
]
const TARGET_ERRORS: AddonTargetError[] = [
  'empty', 'too-long', 'control-chars', 'invalid-format', 'reserved-name', 'leading-dash', 'not-text',
  'wrong-platform'
]

// T-0033 : « network-disabled » a un texte revu (en polonais, le mode se nomme « W pełni lokalny »),
// sous la clé « …network-disabled2 » ; les autres codes gardent « <préfixe>.<code> ».
const codeKey = (prefix: string, code: string): string =>
  `${prefix}.${code === 'network-disabled' ? 'network-disabled2' : code}`

describe('traductions des add-ons', () => {
  const required: string[] = [
    ...INSTALL_ERRORS.map((c) => codeKey('modules.addons.installError', c)),
    ...RUN_ERRORS.map((c) => codeKey('modules.addons.runError', c)),
    'modules.addons.runError.image-missing',
    'modules.addons.runError.image-loading',
    ...TARGET_ERRORS.map((c) => `modules.addons.targetError.${c}`),
    ...ADDON_RISKS.map((r) => `modules.addons.risk.${r}`),
    ...ADDON_RISKS.map((r) => `modules.addons.riskHint.${r}`),
    ...['absent', 'installed', 'outdated', 'broken', 'installing', 'running'].map((s) => `modules.addons.state.${s}`),
    ...['network-disabled', 'platform-unsupported', 'unavailable'].map((p) => codeKey('modules.addons.problem', p)),
    ...['invalid-request', 'busy', 'declined', 'failed'].map((c) => `modules.addons.uninstallError.${c}`),
    ...['install', 'update', 'repair'].map((a) => `modules.addons.action.${a}`),
    'modules.addons.installType.pip',
    'modules.addons.installType.binary'
  ]

  it('chaque code, risque et état a un texte non vide dans les trois langues', () => {
    for (const key of required) {
      for (const dict of [fr, en, pl] as Array<Record<string, string>>) {
        expect(Object.hasOwn(dict, key), key).toBe(true)
        expect(dict[key].trim().length, key).toBeGreaterThan(0)
      }
    }
  })

  it('les clés modules.addons.* sont identiques en fr, en et pl', () => {
    const keys = (d: Record<string, string>): string[] =>
      Object.keys(d).filter((k) => k.startsWith('modules.addons.')).sort()
    expect(keys(en)).toEqual(keys(fr))
    expect(keys(pl)).toEqual(keys(fr))
  })

  it('les paramètres {…} sont conservés dans chaque traduction', () => {
    const params = (s: string): string[] => (s.match(/\{[a-z]+\}/g) ?? []).sort()
    for (const key of Object.keys(fr).filter((k) => k.startsWith('modules.addons.'))) {
      const ref = params(fr[key as MessageKey])
      expect(params(en[key as MessageKey]), key).toEqual(ref)
      expect(params(pl[key as MessageKey]), key).toEqual(ref)
    }
  })

  it('libellés résolus (jamais la clé brute)', () => {
    expect(riskLabel('intrusive')).toBe('Intrusif')
    expect(installErrorMessage('hash-mismatch')).not.toContain('modules.')
    expect(addonRunErrorMessage('consent-required')).not.toContain('modules.')
    expect(addonRunErrorMessage('image-missing')).not.toContain('modules.')
  })
})

describe('addonLang / addonText', () => {
  it('langue des dialogues natifs', () => {
    expect(addonLang('fr')).toBe('fr')
    expect(addonLang('en')).toBe('en')
    expect(addonLang('pl')).toBe('pl')
  })
  it('texte trilingue avec repli français', () => {
    expect(addonText({ fr: 'a', en: 'b', pl: 'c' }, 'pl')).toBe('c')
    expect(addonText({ fr: 'a', en: '  ', pl: 'c' }, 'en')).toBe('a')
    expect(addonText(null, 'fr')).toBe('')
  })
})

describe('addonCardPlan', () => {
  it('absent → Installer ; installé → aucune action principale, désinstallable', () => {
    expect(addonCardPlan(info('sherlock'))).toEqual({
      primary: 'install',
      blockedBy: null,
      canUninstall: false,
      showConsent: false
    })
    const ready = addonCardPlan(info('sherlock', { state: 'installed' }))
    expect(ready.primary).toBeNull()
    expect(ready.canUninstall).toBe(true)
    expect(ready.showConsent).toBe(true)
  })
  it('outdated → Mettre à jour ; broken → Réparer', () => {
    expect(addonCardPlan(info('maigret', { state: 'outdated' })).primary).toBe('update')
    expect(addonCardPlan(info('maigret', { state: 'broken' })).primary).toBe('repair')
  })
  it('installation en cours (main ou locale) → Annuler, rien d’autre', () => {
    expect(addonCardPlan(info('holehe', { installing: true }))).toMatchObject({ primary: 'cancel', canUninstall: false })
    expect(addonCardPlan(info('holehe'), true).primary).toBe('cancel')
  })
  it('mode 100 % local : installation bloquée avec la raison, désinstallation possible', () => {
    const plan = addonCardPlan(info('subfinder', { state: 'outdated', problem: 'network-disabled' }))
    expect(plan.primary).toBe('update')
    expect(plan.blockedBy).toBe('modules.addons.problem.network-disabled2')
    expect(plan.canUninstall).toBe(true)
  })
  it('jamais de désinstallation pendant une exécution', () => {
    expect(addonCardPlan(info('sherlock', { state: 'installed', running: true })).canUninstall).toBe(false)
  })
})

describe('clic droit : add-ons d’une entité', () => {
  it('« run » seulement si installé, à jour, consenti et sans problème', () => {
    expect(addonMenuAction(info('sherlock', READY))).toBe('run')
    expect(addonMenuAction(undefined)).toBe('open')
    expect(addonMenuAction(info('sherlock'))).toBe('open')
    expect(addonMenuAction(info('sherlock', { ...READY, consent: false }))).toBe('open')
    expect(addonMenuAction(info('sherlock', { ...READY, state: 'outdated' }))).toBe('open')
    expect(addonMenuAction(info('sherlock', { ...READY, state: 'broken' }))).toBe('open')
    expect(addonMenuAction(info('sherlock', { ...READY, problem: 'network-disabled' }))).toBe('open')
    expect(addonMenuAction(info('sherlock', { ...READY, installing: true }))).toBe('open')
  })

  it('indice affiché à droite', () => {
    expect(addonMenuHint(info('sherlock', READY))).toBeNull()
    expect(addonMenuHint(null)).toBe('modules.addons.menu.notInstalled')
    expect(addonMenuHint(info('sherlock', { ...READY, consent: false }))).toBe('modules.addons.menu.needsConsent')
    expect(addonMenuHint(info('sherlock', { problem: 'network-disabled' }))).toBe(
      'modules.addons.menu.problem.network-disabled'
    )
  })

  it('revue 3 (3) : l’indice du menu reste court ; la phrase complète va dans l’infobulle', () => {
    const problems = ['network-disabled', 'platform-unsupported', 'unavailable'] as const
    const states: Array<AddonInfo | null> = [
      null,
      info('sherlock'),
      info('sherlock', { ...READY, consent: false }),
      info('sherlock', { state: 'outdated' }),
      info('sherlock', { state: 'broken' }),
      info('sherlock', { installing: true }),
      ...problems.map((problem) => info('sherlock', { ...READY, problem }))
    ]
    for (const dict of [fr, en, pl] as Array<Record<string, string>>) {
      for (const state of states) {
        const key = addonMenuHint(state)
        expect(key).not.toBeNull()
        expect(Object.hasOwn(dict, key as string), key as string).toBe(true)
        // Le sous-menu fait ~298 px : au-delà d'une trentaine de caractères, l'indice
        // écrasait le nom de l'add-on (la phrase « 100 % local » en faisait 80).
        expect(dict[key as string].length, key as string).toBeLessThanOrEqual(28)
      }
    }
    for (const problem of problems) {
      expect(addonMenuHintTitle(info('sherlock', { ...READY, problem }))).toBe(codeKey('modules.addons.problem', problem))
    }
    expect(addonMenuHintTitle(info('sherlock', READY))).toBeNull()
    expect(addonMenuHintTitle(null)).toBeNull()
  })

  it('revue 3 (3) : bouton « Analyser un fichier… » désactivé — l’infobulle garde la phrase complète', () => {
    const exiftool = addonById('exiftool')
    const blocked = info('exiftool', { ...READY, problem: 'network-disabled' })
    const plan = addonFileRunPlan(exiftool, blocked, true)
    expect(plan.disabledBy).not.toBeNull()
    // Pas l'indice court du menu (« mode local »), qui n'explique rien sur un bouton.
    expect(addonFileRunDisabledTitle(plan.disabledBy, blocked)).toBe('modules.addons.problem.network-disabled2')
    // Les autres raisons passent telles quelles ; bouton actif : aucune raison.
    expect(addonFileRunDisabledTitle('modules.addons.fileRun.noBoard', blocked)).toBe('modules.addons.fileRun.noBoard')
    const unconsented = info('exiftool', { ...READY, consent: false })
    expect(addonFileRunDisabledTitle(addonFileRunPlan(exiftool, unconsented, true).disabledBy, unconsented)).toBe(
      'modules.addons.menu.needsConsent'
    )
    expect(addonFileRunDisabledTitle(null, info('exiftool', READY))).toBeNull()
  })

  it('add-ons proposés selon le type d’entité', () => {
    const ids = (type: string): string[] => addonMenuItems(type, []).map((item) => item.entry.id)
    expect(ids('username')).toEqual(expect.arrayContaining(['maigret', 'sherlock', 'instaloader']))
    expect(ids('username')).not.toContain('holehe')
    expect(ids('email_address')).toEqual(['holehe'])
    expect(ids('domain_name')).toEqual(expect.arrayContaining(['subfinder', 'dnstwist', 'theharvester']))
    // D10 : PhoneInfoga retiré, aucun add-on sur un numéro de téléphone en 2.0.
    expect(ids('phone_number')).toEqual([])
    expect(ids('image')).toEqual(['exiftool'])
    expect(ids('account_profile')).toContain('instaloader')
    expect(ids('custom:foo')).toEqual([])
    expect(ids('person')).toEqual([])
  })

  it('état du main associé par id (liste non chargée → ouvre la fiche)', () => {
    const items = addonMenuItems('email_address', [info('holehe', READY)])
    expect(items[0].info?.id).toBe('holehe')
    expect(items[0].action).toBe('run')
    expect(addonMenuItems('email_address', [])[0].action).toBe('open')
  })

  it('les add-ons ne sont jamais des modules : « Tous les modules » ne peut pas les inclure', () => {
    // Un module Python portant un slug addon_* serait filtré par le main ; même s'il
    // atteignait la liste, il ne serait lancé qu'en module Python, jamais en add-on.
    const python: ModuleInfo[] = [
      {
        slug: 'gravatar_profile',
        name: 'Gravatar',
        version: '1',
        kind: 'email',
        targets: ['email'],
        tier: 'bundled',
        state: 'declared',
        origin: 'bundled',
        description: '',
        domains: [],
        issues: []
      } as unknown as ModuleInfo
    ]
    const all = modulesForEntity(python, 'email_address').map((m) => m.slug)
    expect(all.some((slug) => slug.startsWith('addon_'))).toBe(false)
  })
})

describe('splitRunSlugs / pickExplicitAddon', () => {
  it('sépare slugs d’add-on connus et modules Python, sans doublon', () => {
    const res = splitRunSlugs(['dns_records', 'addon_sherlock', 'addon_sherlock', 'addon_unknown', 'dns_records'])
    expect(res.modules).toEqual(['dns_records'])
    expect(res.addons.map((e) => e.id)).toEqual(['sherlock'])
  })
  it('un add-on se lance seul, sur une seule entité', () => {
    const sherlock = addonById('sherlock')!
    const maigret = addonById('maigret')!
    expect(pickExplicitAddon(1, [sherlock])).toEqual({ entry: sherlock })
    expect(pickExplicitAddon(2, [sherlock])).toEqual({ refused: 'multi-seed' })
    expect(pickExplicitAddon(1, [sherlock, maigret])).toEqual({ refused: 'multi-addon' })
    expect(pickExplicitAddon(3, [])).toEqual({ refused: 'none' })
  })
  it('« tous les modules » (aucun slug) ne contient aucun add-on', () => {
    // Le menu passe les slugs des modules Python compatibles uniquement.
    expect(splitRunSlugs([]).addons).toEqual([])
  })
})

describe('progressSnippet', () => {
  it('borne la longueur et retire les caractères de contrôle', () => {
    expect(progressSnippet('[+] GitHub:\thttps://github.com/alice\r')).toBe('[+] GitHub: https://github.com/alice')
    const long = progressSnippet('x'.repeat(500), 40)
    expect(long.length).toBe(40)
    expect(long.endsWith('…')).toBe(true)
    expect(progressSnippet('‮evil​')).toBe('evil')
  })
})

describe('octets de l’image d’une entité', () => {
  it('couverture = première image de la galerie', () => {
    expect(entityCoverImageRef({ images: [{ hash: 'abcdefghijklmnopqrstuv' }, { hash: 'zzzzzzzzzzzzzzzzzzzzzz' }] })).toBe(
      'abcdefghijklmnopqrstuv'
    )
    expect(entityCoverImageRef({ images: [] })).toBeNull()
    expect(entityCoverImageRef({})).toBeNull()
    expect(entityCoverImageRef(undefined)).toBeNull()
  })

  it('décode une data-URL base64 (le type MIME annoncé est ignoré)', () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]
    const b64 = Buffer.from(png).toString('base64')
    const res = dataUrlToBytes(`data:image/webp;base64,${b64}`)
    expect(res.ok).toBe(true)
    if (res.ok) expect([...res.bytes]).toEqual(png)
  })

  it('refuse avant décodage au-delà du plafond', () => {
    const b64 = Buffer.alloc(3000).toString('base64')
    expect(dataUrlToBytes(`data:image/png;base64,${b64}`, 2000)).toEqual({ ok: false, error: 'too-large' })
    expect(dataUrlToBytes(`data:image/png;base64,${b64}`, 3000).ok).toBe(true)
    expect(ADDON_LIMITS.maxImageBytes).toBe(50 * 1024 * 1024)
  })

  it('refuse ce qui n’est pas une data-URL base64 valide', () => {
    expect(dataUrlToBytes('https://example.com/a.png')).toEqual({ ok: false, error: 'invalid' })
    expect(dataUrlToBytes('data:image/png,abc')).toEqual({ ok: false, error: 'invalid' })
    expect(dataUrlToBytes('data:image/png;base64,')).toEqual({ ok: false, error: 'invalid' })
    expect(dataUrlToBytes('data:image/png;base64,@@@@')).toEqual({ ok: false, error: 'invalid' })
    expect(dataUrlToBytes(42 as unknown as string)).toEqual({ ok: false, error: 'invalid' })
  })
})

describe('formatAddonSize', () => {
  it('unités lisibles', () => {
    expect(formatAddonSize(512)).toBe('512 o')
    expect(formatAddonSize(2048)).toBe('2 Ko')
    expect(formatAddonSize(5 * 1024 * 1024)).toBe('5.0 Mo')
    expect(formatAddonSize(null)).toBe('—')
    expect(formatAddonSize(-1)).toBe('—')
  })
})

describe('store/addons', () => {
  it('plus aucun état d’onglet ni de mise en avant : la fiche s’ouvre dans le Market', () => {
    // L'ancien onglet « Add-ons » du panneau Modules (tabActive, focusId, openTab) a
    // disparu : le clic droit ouvre la fiche détails par useMarket.openMarket('addon:<id>')
    // (voir tests/marketStore.test.ts).
    const state = useAddons.getState() as unknown as Record<string, unknown>
    for (const key of ['tabActive', 'focusId', 'openTab', 'setTabActive', 'clearFocus']) {
      expect(Object.hasOwn(state, key), key).toBe(false)
    }
  })

  it('sans pont preload, les actions échouent proprement', async () => {
    expect(await useAddons.getState().install('sherlock', 'fr')).toBeNull()
    expect(await useAddons.getState().uninstall('sherlock', 'fr')).toBeNull()
    expect(await useAddons.getState().setConsent('sherlock', true, 'fr')).toBe(false)
  })

  it('chaque entrée du catalogue a un nom (utilisé pour les libellés des liens)', () => {
    for (const entry of ADDON_CATALOG) expect(entry.name.length).toBeGreaterThan(0)
  })
})
