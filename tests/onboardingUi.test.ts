/**
 * v2.0 (T-0017, L9) — logique pure du cadre de l'assistant des outils de recherche
 * (components/onboarding/onboardingUi.ts) : écrans selon le mode local, navigation, annonces,
 * pied de fenêtre, récapitulatif et rappel OPSEC de l'écran 5. Aucun DOM, aucune sonde.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addonName,
  addonsInstalledInMemory,
  doneRecapLines,
  doneTip,
  footerPlan,
  HOME_TOOLS_SELECTOR,
  nextStep,
  onboardingSteps,
  opsecReminder,
  opsecReminderKey,
  packNames,
  packsMissed,
  prevStep,
  returnFocusHome,
  STEP_TITLE_KEYS,
  stepAnnouncement,
  stepCounter,
  stepPosition,
  titleBackTabTarget,
  visibleStep,
  WHATS_NEW_LINE_KEYS,
  type DoneRecapInput,
  type FooterInput
} from '@/components/onboarding/onboardingUi'
import type { AddonsRecap } from '@/components/onboarding/onboardingAddons'
import { tabTarget } from '@/components/common/Modal'
import type { AddonInfo } from '@shared/addons/types'
import { ONBOARDING_STEPS, type PacksApplyResult } from '@/store/onboarding'
import { setLocale, t, tn, type Locale, type MessageKey } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const LOCALES: readonly Locale[] = ['fr', 'en', 'pl']
const DICTS: Readonly<Record<Locale, Readonly<Record<MessageKey, string>>>> = { fr, en, pl }
const NETWORK = onboardingSteps({ local: false })
const LOCAL = onboardingSteps({ local: true })

afterEach(() => setLocale('fr'))

describe('écrans selon le mode réseau', () => {
  it('standard : les 5 écrans ; « 100 % local » : ni Python ni add-ons', () => {
    expect(NETWORK).toEqual(['welcome', 'packs', 'env', 'addons', 'done'])
    expect(NETWORK).toEqual([...ONBOARDING_STEPS])
    expect(LOCAL).toEqual(['welcome', 'packs', 'done'])
  })

  it('listes stables d’un appel à l’autre, et gelées', () => {
    expect(onboardingSteps({ local: true })).toBe(LOCAL)
    expect(onboardingSteps({ local: false })).toBe(NETWORK)
    expect(Object.isFrozen(LOCAL)).toBe(true)
  })

  it('visibleStep : un écran disparu donne l’écran suivant présent', () => {
    for (const step of NETWORK) expect(visibleStep(step, NETWORK)).toBe(step)
    expect(visibleStep('env', LOCAL)).toBe('done')
    expect(visibleStep('addons', LOCAL)).toBe('done')
    expect(visibleStep('packs', LOCAL)).toBe('packs')
  })

  it('nextStep et prevStep : bornes et sauts en local', () => {
    expect(nextStep('welcome', NETWORK)).toBe('packs')
    expect(nextStep('packs', NETWORK)).toBe('env')
    expect(nextStep('env', NETWORK)).toBe('addons')
    expect(nextStep('addons', NETWORK)).toBe('done')
    expect(nextStep('done', NETWORK)).toBeNull()
    expect(prevStep('welcome', NETWORK)).toBeNull()
    expect(prevStep('env', NETWORK)).toBe('packs')
    expect(nextStep('packs', LOCAL)).toBe('done')
    expect(prevStep('done', LOCAL)).toBe('packs')
    expect(nextStep('done', LOCAL)).toBeNull()
    // Écran disparu : on part de l'écran affiché.
    expect(prevStep('env', LOCAL)).toBe('packs')
  })

  it('stepPosition : index à partir de 1, total stable selon le mode', () => {
    expect(stepPosition('welcome', NETWORK)).toEqual({ index: 1, total: 5 })
    expect(stepPosition('packs', NETWORK)).toEqual({ index: 2, total: 5 })
    expect(stepPosition('done', NETWORK)).toEqual({ index: 5, total: 5 })
    expect(stepPosition('packs', LOCAL)).toEqual({ index: 2, total: 3 })
    expect(stepPosition('env', LOCAL)).toEqual({ index: 3, total: 3 })
  })
})

describe('titres et annonces, dans les trois langues', () => {
  const STEP_OF: Record<Locale, (i: number, n: number) => string> = {
    fr: (i, n) => `Étape ${i} sur ${n}`,
    en: (i, n) => `Step ${i} of ${n}`,
    pl: (i, n) => `Krok ${i} z ${n}`
  }

  for (const locale of LOCALES) {
    it(`${locale} : « Étape x sur n » et annonce avec le titre de l’écran`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      expect(stepCounter('packs', NETWORK)).toBe(STEP_OF[locale](2, 5))
      expect(stepCounter('packs', LOCAL)).toBe(STEP_OF[locale](2, 3))
      const announce = stepAnnouncement('packs', NETWORK)
      expect(announce.startsWith(STEP_OF[locale](2, 5))).toBe(true)
      expect(announce).toContain(dict['onboarding.packs.title'])
      expect(stepAnnouncement('done', LOCAL)).toContain(STEP_OF[locale](3, 3))
      // Écran disparu : annonce de l'écran affiché.
      expect(stepAnnouncement('addons', LOCAL)).toContain(dict['onboarding.done.title'])
      for (const step of NETWORK) {
        const title = t(STEP_TITLE_KEYS[step])
        expect(title).toBe(dict[STEP_TITLE_KEYS[step]])
        expect(title).not.toMatch(/^onboarding\./)
      }
    })
  }

  it('Nouveautés : 5 lignes distinctes, toutes traduites', () => {
    expect(WHATS_NEW_LINE_KEYS).toHaveLength(5)
    expect(new Set(WHATS_NEW_LINE_KEYS).size).toBe(5)
    for (const key of WHATS_NEW_LINE_KEYS) for (const locale of LOCALES) expect(DICTS[locale][key]).toBeTruthy()
  })
})

describe('pied de fenêtre', () => {
  const input = (overrides: Partial<FooterInput>): FooterInput => ({
    step: 'welcome',
    steps: NETWORK,
    packsReady: true,
    applying: false,
    envPrimary: 'next',
    ...overrides
  })

  it('écran 1 : Plus tard · Commencer, sans Précédent', () => {
    const plan = footerPlan(input({ step: 'welcome' }))
    expect(plan).toMatchObject({ later: true, back: false, openMarket: false })
    expect(plan.primary).toEqual({ action: 'start', labelKey: 'tutorial.start', disabled: false, busy: false })
  })

  it('écran 2 : Suivant désactivé tant que la liste n’est pas lue, occupé pendant l’application', () => {
    expect(footerPlan(input({ step: 'packs' }))).toMatchObject({
      later: true,
      back: true,
      primary: { action: 'next', labelKey: 'tutorial.next', disabled: false, busy: false }
    })
    expect(footerPlan(input({ step: 'packs', packsReady: false })).primary.disabled).toBe(true)
    const applying = footerPlan(input({ step: 'packs', packsReady: false, applying: true }))
    expect(applying.primary).toMatchObject({ disabled: true, busy: true })
    // « Plus tard » reste là : il ferme sans rien annuler.
    expect(applying.later).toBe(true)
  })

  it('écran 3 : « Passer » tant que rien n’est prêt, « Suivant » sinon', () => {
    expect(footerPlan(input({ step: 'env', envPrimary: 'skip' })).primary).toMatchObject({
      action: 'skip',
      labelKey: 'onboarding.skip',
      disabled: false
    })
    expect(footerPlan(input({ step: 'env', envPrimary: 'next' })).primary).toMatchObject({
      action: 'next',
      labelKey: 'tutorial.next'
    })
    expect(footerPlan(input({ step: 'env' }))).toMatchObject({ later: true, back: true })
  })

  it('écran 4 : Suivant toujours possible (la file des add-ons continue)', () => {
    const plan = footerPlan(input({ step: 'addons', packsReady: false, applying: true }))
    expect(plan).toMatchObject({ later: true, back: true, openMarket: false })
    expect(plan.primary).toMatchObject({ action: 'next', disabled: false, busy: false })
  })

  it('écran 5 : Ouvrir le Market · Terminer, sans Plus tard ni Précédent', () => {
    for (const steps of [NETWORK, LOCAL]) {
      const plan = footerPlan(input({ step: 'done', steps }))
      expect(plan).toMatchObject({ later: false, back: false, openMarket: true })
      expect(plan.primary).toMatchObject({ action: 'finish', labelKey: 'tutorial.finish', disabled: false })
    }
  })

  it('écran disparu en local : le pied est celui de l’écran affiché', () => {
    expect(footerPlan(input({ step: 'env', steps: LOCAL })).primary.action).toBe('finish')
  })
})

describe('écran 5 : récapitulatif', () => {
  const apply = (overrides: Partial<PacksApplyResult>): PacksApplyResult => ({
    error: null,
    packs: ['pseudo', 'email'],
    optIns: [],
    installed: [],
    failed: [],
    notAttempted: [],
    enabled: [],
    disabled: [],
    skipped: [],
    addons: [],
    stopped: false,
    ...overrides
  })
  const noAddons: AddonsRecap = { installed: [], declined: [], failed: [], notAttempted: [], running: false }
  const recap = (overrides: Partial<DoneRecapInput>): DoneRecapInput => ({
    local: false,
    lastApply: apply({}),
    env: 'ready',
    addons: noAddons,
    ...overrides
  })
  const text = (input: DoneRecapInput, id: string): string | undefined =>
    doneRecapLines(input).find((line) => line.id === id)?.text

  for (const locale of LOCALES) {
    it(`${locale} : packs, modules, Python, outils ; aucune clé brute ni accolade`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const lines = doneRecapLines(
        recap({
          lastApply: apply({ installed: ['a', 'b', 'c'], enabled: ['d'], disabled: ['e', 'f'] }),
          addons: { ...noAddons, installed: ['maigret', 'holehe'] }
        })
      )
      expect(lines.map((line) => line.id)).toEqual(['packs', 'modules', 'python', 'tools'])
      for (const line of lines) {
        expect(line.text).not.toMatch(/onboarding\.|packs\.|[{}]/)
        expect(line.text.length).toBeGreaterThan(0)
      }
      expect(lines[0].text).toContain(dict['packs.name.pseudo'])
      expect(lines[0].text).toContain(dict['packs.name.email'])
      expect(lines[1].text).toBe(
        dict['onboarding.done.modules'].replace('{added}', '3').replace('{enabled}', '1').replace('{disabled}', '2')
      )
      expect(lines[2].text).toBe(dict['onboarding.done.python'].replace('{state}', dict['onboarding.done.pythonReady']))
      expect(lines[3].text).toContain(addonName('maigret'))
      expect(lines[3].text).toContain(addonName('holehe'))
    })

    it(`${locale} : modules non ajoutés au pluriel (2, 5, 22)`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      for (const count of [1, 2, 5, 22]) {
        const failed = Array.from({ length: count }, (_, i) => ({ slug: `m${i}`, error: 'integrity' as const }))
        const line = text(recap({ lastApply: apply({ failed }) }), 'failed')
        expect(line).toBeDefined()
        expect(line).toContain(String(count))
        expect(line).not.toMatch(/[{}]/)
      }
      if (locale === 'pl') {
        const at = (count: number): string | undefined =>
          text(recap({ lastApply: apply({ failed: Array.from({ length: count }, (_, i) => ({ slug: `m${i}`, error: 'integrity' as const })) }) }), 'failed')
        expect(at(2)).toBe(dict['onboarding.packs.failed.few'].replace('{count}', '2'))
        expect(at(5)).toBe(dict['onboarding.packs.failed.many'].replace('{count}', '5'))
        expect(at(22)).toBe(dict['onboarding.packs.failed.few'].replace('{count}', '22'))
      }
    })
  }

  it('aucune ligne « non ajoutés » sans échec ; « rien ne change » si rien n’a bougé', () => {
    const input = recap({})
    expect(text(input, 'failed')).toBeUndefined()
    expect(text(input, 'modules')).toBe(t('onboarding.packs.noChange'))
  })

  it('aucun pack coché : « Aucun »', () => {
    expect(packNames([])).toBe(t('common.none'))
    expect(text(recap({ lastApply: apply({ packs: [] }) }), 'packs')).toBe(t('onboarding.done.packs', { list: t('common.none') }))
  })

  it('sans bilan de l’écran 2 (ou après un refus) : ni packs ni modules', () => {
    for (const lastApply of [null, apply({ error: 'busy' })]) {
      const ids = doneRecapLines(recap({ lastApply })).map((line) => line.id)
      expect(ids).toEqual(['python', 'tools'])
    }
  })

  it('Python : prêt, à préparer, jamais vérifié — sans sonde, avec l’onglet du Market', () => {
    const tab = t('modules.tab.env')
    expect(text(recap({ env: 'ready' }), 'python')).toBe(t('onboarding.done.python', { state: t('onboarding.done.pythonReady') }))
    expect(text(recap({ env: 'todo' }), 'python')).toContain(tab)
    expect(text(recap({ env: 'todo' }), 'python')).toContain(t('onboarding.done.pythonTodo', { tab }))
    expect(text(recap({ env: 'unchecked' }), 'python')).toContain(t('onboarding.done.pythonUnchecked', { tab }))
  })

  for (const locale of LOCALES) {
    it(`${locale} : Python en cours de préparation, ou absent de l’installation (EA-3, B7)`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const tab = dict['modules.tab.env']
      const python = (state: string): string => dict['onboarding.done.python'].replace('{state}', state)
      // Préparation lancée à l'écran 3, puis « Passer » : jamais « à préparer ».
      const preparing = text(recap({ env: 'preparing' }), 'python')
      expect(preparing).toBe(python(dict['onboarding.done.pythonPreparing'].replace('{tab}', tab)))
      expect(preparing).not.toContain(dict['onboarding.done.pythonTodo'].replace('{tab}', tab))
      // Moteur absent de l'installation : aucun renvoi vers l'onglet, qui n'y peut rien.
      const missing = text(recap({ env: 'missing' }), 'python')
      expect(missing).toBe(python(dict['onboarding.done.pythonMissing']))
      expect(missing).not.toContain(tab)
      expect(missing).not.toContain('Market')
      for (const line of [preparing, missing]) expect(line).not.toMatch(/onboarding\.|[{}]/)
    })
  }

  it('pl : « Silnik Pythona: gotowy » (accord au masculin, B9)', () => {
    setLocale('pl')
    const line = text(recap({ env: 'ready' }), 'python')
    expect(line).toBe('Silnik Pythona: gotowy')
    expect(line).not.toContain(pl['modules.env.ready'])
  })

  it('packsMissed : échecs hors « déjà installé », plus les modules non tentés', () => {
    expect(packsMissed(apply({}))).toBe(0)
    expect(packsMissed(apply({ failed: [{ slug: 'a', error: 'already-installed' }] }))).toBe(0)
    expect(
      packsMissed(
        apply({
          failed: [
            { slug: 'a', error: 'busy' },
            { slug: 'b', error: 'already-installed' },
            { slug: 'c', error: 'integrity' }
          ],
          notAttempted: ['d', 'e', 'f']
        })
      )
    ).toBe(5)
  })

  for (const locale of LOCALES) {
    it(`${locale} : application arrêtée en route — non tentés comptés, jamais « Rien ne change » (C1, B2)`, () => {
      setLocale(locale)
      const stopped = apply({
        packs: ['ip', 'company', 'places'],
        stopped: true,
        failed: [{ slug: 'rdap_ip', error: 'busy' }],
        notAttempted: ['ipwhois_geo', 'fr_company_registry', 'gleif_lei', 'fr_address_geocode', 'btc_address']
      })
      const input = recap({ lastApply: stopped })
      expect(text(input, 'modules')).not.toBe(t('onboarding.packs.noChange'))
      expect(text(input, 'modules')).toBe(t('onboarding.done.modules', { added: 0, enabled: 0, disabled: 0 }))
      // 1 échec + 5 non tentés : 6 modules, pas 1.
      expect(text(input, 'failed')).toBe(tn('onboarding.packs.failed', 6))
    })
  }

  it('« déjà installé » n’est pas un échec : ni ligne « non ajoutés », et « Rien ne change » reste juste', () => {
    const input = recap({ lastApply: apply({ failed: [{ slug: 'a', error: 'already-installed' }] }) })
    expect(text(input, 'failed')).toBeUndefined()
    expect(text(input, 'modules')).toBe(t('onboarding.packs.noChange'))
  })

  it('outils : « Aucun » sans add-on ; file en cours signalée', () => {
    expect(text(recap({}), 'tools')).toBe(t('onboarding.done.tools', { list: t('common.none') }))
    const running = text(recap({ addons: { ...noAddons, installed: ['sherlock'], running: true } }), 'tools')
    expect(running).toContain(addonName('sherlock'))
    expect(running).toContain(t('modules.addons.installing'))
    // Refusés ou en échec : pas cités comme installés.
    const declined = text(recap({ addons: { ...noAddons, declined: ['holehe'], failed: ['maigret'] } }), 'tools')
    expect(declined).not.toContain(addonName('holehe'))
    expect(declined).not.toContain(addonName('maigret'))
  })

  it('outils déjà installés, connus en mémoire, cités avec ceux de la file, sans doublon (B7)', () => {
    // Réouverture de l'assistant : Sherlock et Holehe déjà installés (✓ à l'écran 4), file vide.
    const reopened = text(recap({ installedAddons: ['sherlock', 'holehe'] }), 'tools')
    expect(reopened).toBe(t('onboarding.done.tools', { list: `${addonName('sherlock')}, ${addonName('holehe')}` }))
    expect(reopened).not.toContain(t('common.none'))
    const both = text(recap({ addons: { ...noAddons, installed: ['maigret'] }, installedAddons: ['maigret', 'sherlock'] }), 'tools')
    expect(both).toBe(t('onboarding.done.tools', { list: `${addonName('maigret')}, ${addonName('sherlock')}` }))
  })

  for (const locale of LOCALES) {
    it(`${locale} : outils refusés ou en échec, ligne « Non installés » vers le Catalogue (B7)`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const input = recap({ addons: { ...noAddons, installed: ['sherlock'], failed: ['maigret'], declined: ['holehe'] } })
      const ids = doneRecapLines(input).map((line) => line.id)
      expect(ids).toEqual(['packs', 'modules', 'python', 'tools', 'toolsNotInstalled'])
      expect(text(input, 'toolsNotInstalled')).toBe(
        dict['onboarding.done.toolsNotInstalled']
          .replace('{list}', `${addonName('maigret')}, ${addonName('holehe')}`)
          .replace('{tab}', dict['modules.market.tab.catalogue'])
      )
      expect(text(input, 'toolsNotInstalled')).not.toMatch(/onboarding\.|[{}]/)
    })
  }

  it('pas de ligne « Non installés » sans échec ni refus ; un outil installé depuis n’y figure plus', () => {
    expect(text(recap({}), 'toolsNotInstalled')).toBeUndefined()
    // Pas tentés (« Annuler ») : la consigne ne compte que les échecs et les refus.
    expect(text(recap({ addons: { ...noAddons, notAttempted: ['maigret'] } }), 'toolsNotInstalled')).toBeUndefined()
    // Échec dans la file, puis installé ailleurs (Market) : il est cité comme installé, pas en échec.
    const later = recap({ addons: { ...noAddons, failed: ['maigret'] }, installedAddons: ['maigret'] })
    expect(text(later, 'toolsNotInstalled')).toBeUndefined()
    expect(text(later, 'tools')).toContain(addonName('maigret'))
  })

  it('addonsInstalledInMemory : installés et à jour seulement (comme les ✓ de l’écran 4), sans sonde', () => {
    const info = (id: string, state: AddonInfo['state'], installing = false): AddonInfo =>
      ({ id, state, installing }) as unknown as AddonInfo
    expect(
      addonsInstalledInMemory([
        info('maigret', 'installed'),
        info('sherlock', 'outdated'),
        info('holehe', 'broken'),
        info('subfinder', 'absent'),
        info('maigret', 'installed'),
        info('inconnu', 'installed'),
        info('theharvester', 'installed', true),
        info('exiftool', 'installed')
      ])
    ).toEqual(['maigret', 'exiftool'])
    expect(addonsInstalledInMemory([])).toEqual([])
  })

  it('« 100 % local » : ni ligne Python ni ligne des outils', () => {
    const ids = doneRecapLines(recap({ local: true, env: 'local', addons: { ...noAddons, installed: ['maigret'] } })).map(
      (line) => line.id
    )
    expect(ids).toEqual(['packs', 'modules'])
  })

  it('nom d’un add-on : celui du catalogue', () => {
    expect(addonName('maigret')).toBe('Maigret')
  })
})

describe('clavier : Maj+Tab depuis le titre focalisable (B1)', () => {
  interface Fake {
    name: string
    isConnected: boolean
    getClientRects: () => unknown[]
    focus?: () => void
  }
  const el = (name: string, shown = true): Fake => ({ name, isConnected: true, getClientRects: () => (shown ? [{}] : []) })
  const frameOf = (items: Fake[]): HTMLElement => {
    const frame = { querySelectorAll: () => items, contains: (node: unknown) => node === frame || items.includes(node as Fake) }
    return frame as unknown as HTMLElement
  }
  // Le titre (tabIndex -1) est dans le cadre mais pas dans la liste des focalisables de la modale.
  const title = el('titre')
  const close = el('fermer')
  const later = el('plus tard')
  const next = el('suivant')
  const hidden = el('masqué', false)
  const frame = frameOf([close, later, next, hidden])
  const key = (overrides: Partial<{ key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({
    key: 'Tab',
    shiftKey: true,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    ...overrides
  })

  it('la modale seule laisse passer Maj+Tab depuis le titre (le défaut)', () => {
    expect(tabTarget(frame, title as unknown as Element, true)).toBeNull()
  })

  it('Maj+Tab sur le titre : le dernier focalisable visible du cadre', () => {
    expect(titleBackTabTarget(key(), frame)).toBe(next)
  })

  it('rien d’autre n’est intercepté : Tab, Entrée, Alt, Ctrl, Méta, cadre absent ou vide', () => {
    expect(titleBackTabTarget(key({ shiftKey: false }), frame)).toBeNull()
    expect(titleBackTabTarget(key({ key: 'Enter' }), frame)).toBeNull()
    expect(titleBackTabTarget(key({ altKey: true }), frame)).toBeNull()
    expect(titleBackTabTarget(key({ ctrlKey: true }), frame)).toBeNull()
    expect(titleBackTabTarget(key({ metaKey: true }), frame)).toBeNull()
    expect(titleBackTabTarget(key(), null)).toBeNull()
    expect(titleBackTabTarget(key(), frameOf([hidden]))).toBeNull()
  })
})

describe('fermeture : focus rendu au bouton « Outils de recherche » s’il est perdu (OUV-3, B8)', () => {
  const body = { name: 'body' } as unknown as Element
  const tools = { focus: vi.fn() }
  const doc = (active: Element | null, found: unknown = tools) => ({
    activeElement: active,
    body,
    querySelector: vi.fn(() => found as Element | null)
  })

  it('sélecteur partagé avec l’accueil', () => {
    expect(HOME_TOOLS_SELECTOR).toBe('[data-ob="home-tools"]')
  })

  it('focus sur <body> (ou nulle part) : le bouton de l’accueil le reprend, sans défilement', () => {
    for (const active of [body, null]) {
      tools.focus.mockClear()
      const d = doc(active)
      expect(returnFocusHome(d)).toBe(tools)
      expect(d.querySelector).toHaveBeenCalledWith(HOME_TOOLS_SELECTOR)
      expect(tools.focus).toHaveBeenCalledWith({ preventScroll: true })
    }
  })

  it('focus déjà ailleurs (élément d’ouverture retrouvé, Market ouvert) : rien ne bouge', () => {
    tools.focus.mockClear()
    const d = doc({ name: 'bouton' } as unknown as Element)
    expect(returnFocusHome(d)).toBeNull()
    expect(d.querySelector).not.toHaveBeenCalled()
    expect(tools.focus).not.toHaveBeenCalled()
  })

  it('pas d’accueil (tableau ouvert) : rien', () => {
    expect(returnFocusHome(doc(body, null))).toBeNull()
  })
})

describe('écran 5 : rappel OPSEC et astuce', () => {
  it('variante selon le masquage', () => {
    expect(opsecReminderKey(false)).toBe('onboarding.done.opsec')
    expect(opsecReminderKey(true)).toBe('onboarding.done.opsecHidden')
  })

  for (const locale of LOCALES) {
    it(`${locale} : jamais « avant chaque recherche » ; la variante masquée cite Paramètres › Réseau`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const shown = opsecReminder(false)
      const hidden = opsecReminder(true)
      expect(shown).toBe(dict['onboarding.done.opsec'])
      for (const sentence of [shown, hidden]) {
        expect(sentence).not.toMatch(/avant chaque|before (each|every)|przed każdym/i)
        expect(sentence).not.toMatch(/[{}]/)
      }
      expect(hidden).toContain(`${dict['settings.title']} › ${dict['settings.tabNetwork']}`)
      expect(doneTip()).toContain(dict['modules.menu.title'])
      expect(doneTip()).not.toMatch(/[{}]/)
    })
  }
})
