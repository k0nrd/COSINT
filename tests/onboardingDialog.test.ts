/**
 * v2.0 (T-0017, L9) — cadre de l'assistant des outils de recherche (OnboardingDialog.tsx,
 * OnboardingWelcome.tsx, OnboardingDone.tsx, onboarding.css).
 *
 * Rendu HTML statique (renderToStaticMarkup) de la vue et du conteneur, dans les trois langues :
 * fenêtre modale nommée, titre focalisable dans le h2, annonce aria-live, « Étape x sur n », pied
 * de chaque écran, écrans 1 et 5, mode « 100 % local », visiteur. Les écrans 2 à 4 (lots C, D,
 * E) sont remplacés par des bouchons : on vérifie seulement qu'ils sont montés.
 * Comportement : les actions du pied sont appelées sans DOM (sonde, comme homeScreen.test.ts) et
 * lues dans le vrai store. Garde-fous lus dans les sources et dans la feuille de style.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PacksApplyResult } from '@/store/onboarding'

const h = vi.hoisted(() => ({
  applyResult: null as PacksApplyResult | null,
  applyCalls: 0
}))

// Écrans 2 à 4 : bouchons (leurs lots les testent) ; seul leur montage est vérifié ici.
vi.mock('@/components/onboarding/PacksStep', async () => {
  const { createElement: el } = await import('react')
  return { PacksStep: () => el('div', { 'data-stub': 'packs' }) }
})
vi.mock('@/components/onboarding/EnvStep', async () => {
  const { createElement: el } = await import('react')
  return { EnvStep: () => el('div', { 'data-stub': 'env' }) }
})
vi.mock('@/components/onboarding/AddonsStep', async () => {
  const { createElement: el } = await import('react')
  return { AddonsStep: () => el('div', { 'data-stub': 'addons' }) }
})
// Application des choix de l'écran 2 : bilan imposé par le test.
vi.mock('@/components/onboarding/onboardingPacks', () => ({
  packsCanContinue: () => true,
  applyPacks: async () => {
    h.applyCalls += 1
    return h.applyResult
  }
}))

import { OnboardingDialog, OnboardingView, type OnboardingViewProps } from '@/components/onboarding/OnboardingDialog'
import { OnboardingDone } from '@/components/onboarding/OnboardingDone'
import { OnboardingWelcome } from '@/components/onboarding/OnboardingWelcome'
import { doneRecapLines, footerPlan, onboardingSteps, type DoneLine } from '@/components/onboarding/onboardingUi'
import { useOnboarding, type OnboardingStep } from '@/store/onboarding'
import { useAddons } from '@/store/addons'
import type { AddonInfo } from '@shared/addons/types'
import { useMarket } from '@/store/market'
import { useSettings } from '@/store/settings'
import { setLocale, type Locale, type MessageKey } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const LOCALES: readonly Locale[] = ['fr', 'en', 'pl']
const DICTS: Readonly<Record<Locale, Readonly<Record<MessageKey, string>>>> = { fr, en, pl }
const NETWORK = onboardingSteps({ local: false })
const LOCAL = onboardingSteps({ local: true })
const STEP_OF: Record<Locale, (i: number, n: number) => string> = {
  fr: (i, n) => `Étape ${i} sur ${n}`,
  en: (i, n) => `Step ${i} of ${n}`,
  pl: (i, n) => `Krok ${i} z ${n}`
}
const TITLE_KEY: Record<OnboardingStep, MessageKey> = {
  welcome: 'onboarding.welcome.title',
  packs: 'onboarding.packs.title',
  env: 'onboarding.env.title',
  addons: 'onboarding.addons.title',
  done: 'onboarding.done.title'
}
const noop = (): void => undefined

const decode = (html: string): string =>
  html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

function viewProps(overrides: Partial<OnboardingViewProps> = {}): OnboardingViewProps {
  const local = overrides.local ?? false
  const steps = overrides.steps ?? onboardingSteps({ local })
  const step = overrides.step ?? 'welcome'
  return {
    step,
    steps,
    local,
    footer: footerPlan({ step, steps, packsReady: true, applying: false, envPrimary: 'next' }),
    recap: [],
    opsecHidden: false,
    onLater: noop,
    onBack: noop,
    onPrimary: noop,
    onOpenMarket: noop,
    ...overrides
  }
}

function view(overrides: Partial<OnboardingViewProps> = {}): string {
  return decode(renderToStaticMarkup(createElement(OnboardingView, viewProps(overrides))))
}

/** Valeurs de `data-ob` des boutons du pied, dans l'ordre. */
function footerButtons(html: string): string[] {
  const footer = html.slice(html.indexOf('class="ob-footer"'))
  return [...footer.matchAll(/<button[^>]*data-ob="([a-zA-Z]+)"/g)].map((match) => match[1] as string)
}

/** Change, le temps d'un rendu statique, l'état INITIAL d'un store (celui que lit zustand côté serveur). */
function withInitial<T extends object>(store: { getInitialState: () => T }, patch: Partial<T>, run: () => void): void {
  const initial = store.getInitialState() as Record<string, unknown>
  const saved: Record<string, unknown> = {}
  for (const key of Object.keys(patch)) saved[key] = initial[key]
  Object.assign(initial, patch)
  try {
    run()
  } finally {
    Object.assign(initial, saved)
  }
}

/** Rend un composant par une sonde et renvoie l'élément qu'il a rendu (pour lire ses props). */
function probe<P extends object>(component: (props: P) => ReactNode, props: P): ReactNode {
  let tree: ReactNode = null
  function Probe(): ReactElement {
    const element = component(props)
    tree = element
    return createElement('div', null, element)
  }
  renderToStaticMarkup(createElement(Probe))
  return tree
}

/** Props de la vue rendue par le conteneur (assistant ouvert dans l'état initial). */
function containerProps(patch: Partial<ReturnType<typeof useOnboarding.getState>> = {}): OnboardingViewProps {
  const found: { props: OnboardingViewProps | null } = { props: null }
  withInitial(useOnboarding, { wizardOpen: true, ...patch }, () => {
    const element = probe(OnboardingDialog, {})
    if (isValidElement<OnboardingViewProps>(element)) found.props = element.props
  })
  if (found.props === null) throw new Error('assistant non rendu')
  return found.props
}

const flush = (): Promise<void> => new Promise((done) => setTimeout(done, 0))

function applied(overrides: Partial<PacksApplyResult> = {}): PacksApplyResult {
  return {
    error: null,
    packs: ['pseudo'],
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
  }
}

afterEach(() => {
  setLocale('fr')
  h.applyResult = null
  h.applyCalls = 0
  useOnboarding.setState({ wizardOpen: false, step: 'welcome', completedAt: null, lastApply: null, applying: false })
  useSettings.setState({ networkMode: 'standard' })
  if (useMarket.getState().open) useMarket.getState().closeMarket()
})

describe('cadre : fenêtre modale, titre, annonce, « Étape x sur n »', () => {
  for (const locale of LOCALES) {
    for (const step of NETWORK) {
      it(`${locale} · ${step}`, () => {
        setLocale(locale)
        const dict = DICTS[locale]
        const html = view({ step })
        const index = NETWORK.indexOf(step) + 1
        const total = NETWORK.length
        expect(html).toContain(`role="dialog" aria-modal="true" aria-label="${dict['onboarding.title']}"`)
        expect(html).toContain(
          `<h2 class="cm-modal__title"><span id="ob-step-title" class="ob-steptitle" tabindex="-1">${dict[TITLE_KEY[step]]}</span></h2>`
        )
        expect(html).toContain(`<span aria-hidden="true">${STEP_OF[locale](index, total)}</span>`)
        const live = /<p class="ob-sr" role="status" aria-live="polite" aria-atomic="true">([^<]*)<\/p>/.exec(html)
        expect(live?.[1]).toBe(
          dict['onboarding.stepAnnounce']
            .replace('{index}', String(index))
            .replace('{total}', String(total))
            .replace('{title}', dict[TITLE_KEY[step]])
        )
        // Zone d'annonce hors du contenu de l'écran, avant lui.
        expect(html.indexOf('class="ob-sr"')).toBeLessThan(html.indexOf('data-ob-screen') >= 0 ? html.indexOf('data-ob-screen') : html.indexOf('data-stub'))
        expect(html).toContain('class="cm-modal ob-modal"')
        expect(html).not.toMatch(/onboarding\.|tutorial\.|[{}]/)
        expect(html).not.toContain('autofocus')
      })
    }
  }

  it('écrans 2 à 4 : les composants des autres lots sont montés tels quels', () => {
    expect(view({ step: 'packs' })).toContain('data-stub="packs"')
    expect(view({ step: 'env' })).toContain('data-stub="env"')
    expect(view({ step: 'addons' })).toContain('data-stub="addons"')
    expect(view({ step: 'welcome' })).not.toContain('data-stub')
  })

  it('« 100 % local » : « sur 3 », ni écran Python ni écran des add-ons', () => {
    for (const step of LOCAL) {
      const html = view({ local: true, step })
      expect(html).toContain(`<span aria-hidden="true">${STEP_OF.fr(LOCAL.indexOf(step) + 1, 3)}</span>`)
      expect(html).not.toContain('data-stub="env"')
      expect(html).not.toContain('data-stub="addons"')
      expect(html).not.toContain('data-ob="prepare"')
    }
  })
})

describe('pied de fenêtre', () => {
  it('écran 1 : Plus tard · Commencer', () => {
    const html = view({ step: 'welcome' })
    expect(footerButtons(html)).toEqual(['later', 'start'])
    expect(html).toContain(`data-ob="later">${fr['tutorial.later']}</button>`)
    expect(html).toContain(`data-ob="start">${fr['tutorial.start']}</button>`)
  })

  it('écrans 2 à 4 : Plus tard · Précédent · Suivant (ou Passer)', () => {
    expect(footerButtons(view({ step: 'packs' }))).toEqual(['later', 'back', 'next'])
    expect(footerButtons(view({ step: 'addons' }))).toEqual(['later', 'back', 'next'])
    const env = view({
      step: 'env',
      footer: footerPlan({ step: 'env', steps: NETWORK, packsReady: true, applying: false, envPrimary: 'skip' })
    })
    expect(footerButtons(env)).toEqual(['later', 'back', 'skip'])
    expect(env).toContain(`data-ob="skip">${fr['onboarding.skip']}</button>`)
    expect(env).toContain(`data-ob="back">${fr['tutorial.prev']}</button>`)
  })

  it('écran 2 : Suivant désactivé et occupé pendant l’application', () => {
    const html = view({
      step: 'packs',
      footer: footerPlan({ step: 'packs', steps: NETWORK, packsReady: false, applying: true, envPrimary: 'next' })
    })
    expect(html).toMatch(/<button type="button" class="cm-btn cm-btn--primary" data-ob="next" disabled="" aria-busy="true">/)
    expect(view({ step: 'packs' })).not.toContain('disabled=""')
  })

  it('écran 5 : Ouvrir le Market · Terminer, sans Plus tard', () => {
    for (const local of [false, true]) {
      const html = view({ local, step: 'done' })
      expect(footerButtons(html)).toEqual(['openMarket', 'finish'])
      expect(html).toContain(`data-ob="openMarket">${fr['onboarding.done.openMarket']}</button>`)
      expect(html).toContain(`data-ob="finish">${fr['tutorial.finish']}</button>`)
    }
  })

  it('tous les boutons sont de type « button » (Entrée ne soumet rien)', () => {
    for (const step of NETWORK) {
      const html = view({ step })
      const footer = html.slice(html.indexOf('class="ob-footer"'))
      for (const match of footer.matchAll(/<button([^>]*)>/g)) expect(match[1]).toContain('type="button"')
    }
  })
})

describe('écran 1 : accueil', () => {
  for (const locale of LOCALES) {
    it(`${locale} : modules, aucune recherche maintenant, portée du choix ; message local seulement en local`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const html = decode(renderToStaticMarkup(createElement(OnboardingWelcome, { local: false })))
      expect(html).toContain(dict['onboarding.welcome.text'])
      expect(html).toContain(dict['onboarding.noSearchNow'])
      expect(html).toContain(`<p class="ob-callout" role="note" data-ob="scope">${dict['onboarding.welcome.scope']}</p>`)
      expect(html).not.toContain('data-ob="local"')
      expect(html).not.toContain(dict['onboarding.welcome.local'])
      const local = decode(renderToStaticMarkup(createElement(OnboardingWelcome, { local: true })))
      expect(local).toContain(
        `<p class="ob-callout ob-callout--warn" role="note" data-ob="local">${dict['onboarding.welcome.local']}</p>`
      )
      for (const text of [html, local]) {
        expect(text).not.toContain('.cosint-org')
        expect(text).not.toMatch(/onboarding\.|[{}]/)
      }
    })
  }
})

describe('écran 5 : récapitulatif', () => {
  const noAddons = { installed: [], declined: [], failed: [], notAttempted: [], running: false } as const
  const lines: DoneLine[] = doneRecapLines({
    local: false,
    lastApply: applied({ installed: ['a', 'b'] }),
    env: 'todo',
    addons: { ...noAddons, installed: ['maigret'] }
  })
  const done = (local: boolean, opsecHidden: boolean, recap: readonly DoneLine[] = lines): string =>
    decode(renderToStaticMarkup(createElement(OnboardingDone, { lines: recap, local, opsecHidden })))

  for (const locale of LOCALES) {
    it(`${locale} : récapitulatif, rappel OPSEC (2 variantes), astuce`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const recap = doneRecapLines({
        local: false,
        lastApply: applied({ installed: ['a', 'b'] }),
        env: 'todo',
        addons: { ...noAddons, installed: ['maigret'] }
      })
      const html = done(false, false, recap)
      for (const line of recap) expect(html).toContain(`<li data-ob-line="${line.id}">${line.text}</li>`)
      expect(html).toContain(`<p class="ob-callout" role="note" data-ob="opsec">${dict['onboarding.done.opsec']}</p>`)
      expect(html).toContain(dict['onboarding.done.tip'].replace('{modules}', dict['modules.menu.title']))
      const hidden = done(false, true, recap)
      expect(hidden).toContain(
        dict['onboarding.done.opsecHidden']
          .replace('{settings}', dict['settings.title'])
          .replace('{network}', dict['settings.tabNetwork'])
      )
      expect(hidden).not.toContain(dict['onboarding.done.opsec'])
      for (const text of [html, hidden]) expect(text).not.toMatch(/onboarding\.|[{}]/)
    })
  }

  it('« 100 % local » : le texte du mode, aucun rappel OPSEC', () => {
    const html = done(true, false, doneRecapLines({ local: true, lastApply: applied(), env: 'local', addons: noAddons }))
    expect(html).toContain(`data-ob="local">${fr['onboarding.done.local']}</p>`)
    expect(html).not.toContain('data-ob="opsec"')
    expect(html).not.toContain(fr['onboarding.done.opsec'])
    expect(html).not.toContain('data-ob-line="python"')
    expect(html).not.toContain('data-ob-line="tools"')
  })

  it('la vue passe le récapitulatif à l’écran 5', () => {
    const html = view({ step: 'done', recap: lines })
    expect(html).toContain('data-ob-screen="done"')
    expect(html).toContain('data-ob-line="modules"')
  })
})

describe('conteneur : ouverture, visiteur, mode local', () => {
  it('fermé : rien', () => {
    expect(renderToStaticMarkup(createElement(OnboardingDialog))).toBe('')
  })

  it('ouvert : la fenêtre, à l’écran 1', () => {
    withInitial(useOnboarding, { wizardOpen: true }, () => {
      const html = decode(renderToStaticMarkup(createElement(OnboardingDialog)))
      expect(html).toContain('role="dialog"')
      expect(html).toContain('data-ob-screen="welcome"')
      expect(html).toContain(STEP_OF.fr(1, 5))
    })
  })

  it('visiteur : rien, même ouvert (un visiteur ne voit jamais le Market)', () => {
    withInitial(useOnboarding, { wizardOpen: true }, () => {
      withInitial(useMarket, { canEdit: false }, () => {
        expect(renderToStaticMarkup(createElement(OnboardingDialog))).toBe('')
      })
    })
  })

  it('« 100 % local » : 3 écrans, et l’écran 3 disparu donne l’écran 5', () => {
    withInitial(useSettings, { networkMode: 'local' }, () => {
      withInitial(useOnboarding, { wizardOpen: true, step: 'env' }, () => {
        const html = decode(renderToStaticMarkup(createElement(OnboardingDialog)))
        expect(html).toContain(STEP_OF.fr(3, 3))
        expect(html).toContain('data-ob-screen="done"')
        expect(html).toContain('data-ob="local"')
        expect(html).not.toContain('data-stub="env"')
      })
    })
  })

  it('écran 5 : les outils déjà installés sont lus dans le store des add-ons, en mémoire (B7)', () => {
    const installed = { id: 'sherlock', state: 'installed', installing: false } as unknown as AddonInfo
    const absent = { id: 'holehe', state: 'absent', installing: false } as unknown as AddonInfo
    let recap: readonly DoneLine[] = []
    withInitial(useAddons, { addons: [installed, absent] }, () => {
      recap = containerProps({ step: 'done' }).recap
    })
    const tools = recap.find((line) => line.id === 'tools')?.text
    expect(tools).toContain('Sherlock')
    expect(tools).not.toContain('Holehe')
  })

  it('Échap, ✕ et « Plus tard » : la fermeture du store, sans rien annuler', () => {
    const props = containerProps()
    expect(props.onLater).toBe(useOnboarding.getState().closeWizard)
    const modal = probe(OnboardingView, props)
    expect(isValidElement<{ onClose: () => void }>(modal)).toBe(true)
    expect((modal as ReactElement<{ onClose: () => void }>).props.onClose).toBe(useOnboarding.getState().closeWizard)
    useOnboarding.setState({ wizardOpen: true, step: 'packs', applying: true })
    props.onLater()
    expect(useOnboarding.getState().wizardOpen).toBe(false)
    // L'application en cours n'est pas touchée.
    expect(useOnboarding.getState().applying).toBe(true)
  })
})

describe('navigation (actions du pied sur le vrai store)', () => {
  it('Commencer : écran 2, rien n’est appliqué', () => {
    const props = containerProps()
    useOnboarding.setState({ wizardOpen: true, step: 'welcome' })
    props.onPrimary()
    expect(useOnboarding.getState().step).toBe('packs')
    expect(h.applyCalls).toBe(0)
  })

  it('écran 2 : Suivant applique les choix puis avance', async () => {
    const props = containerProps()
    h.applyResult = applied()
    useOnboarding.setState({ wizardOpen: true, step: 'packs' })
    props.onPrimary()
    expect(useOnboarding.getState().step).toBe('packs') // attend la fin de l'application
    await flush()
    expect(h.applyCalls).toBe(1)
    expect(useOnboarding.getState().step).toBe('env')
  })

  it('écran 2 : choix refusés, on reste sur l’écran 2', async () => {
    const props = containerProps()
    h.applyResult = applied({ error: 'busy' })
    useOnboarding.setState({ wizardOpen: true, step: 'packs' })
    props.onPrimary()
    await flush()
    expect(h.applyCalls).toBe(1)
    expect(useOnboarding.getState().step).toBe('packs')
    expect(useOnboarding.getState().completedAt).toBeNull()
  })

  it('écran 2 : application arrêtée en route avec des modules manquants, on reste sur l’écran 2 (C1)', async () => {
    const props = containerProps()
    h.applyResult = applied({
      stopped: true,
      installed: ['a'],
      failed: [{ slug: 'b', error: 'busy' }],
      notAttempted: ['c', 'd']
    })
    useOnboarding.setState({ wizardOpen: true, step: 'packs' })
    props.onPrimary()
    await flush()
    expect(h.applyCalls).toBe(1)
    expect(useOnboarding.getState().step).toBe('packs')
    expect(useOnboarding.getState().completedAt).toBeNull()
    // Un second « Suivant » relance le reste ; s'il aboutit, on avance.
    h.applyResult = applied({ installed: ['b', 'c', 'd'] })
    props.onPrimary()
    await flush()
    expect(h.applyCalls).toBe(2)
    expect(useOnboarding.getState().step).toBe('env')
  })

  it('écran 2 : arrêt sans module manquant (seulement « déjà installé ») : on avance', async () => {
    const props = containerProps()
    h.applyResult = applied({ stopped: true, failed: [{ slug: 'a', error: 'already-installed' }] })
    useOnboarding.setState({ wizardOpen: true, step: 'packs' })
    props.onPrimary()
    await flush()
    expect(useOnboarding.getState().step).toBe('env')
  })

  it('écran 2 : assistant fermé pendant l’application, rien ne bouge ensuite', async () => {
    const props = containerProps()
    h.applyResult = applied()
    useOnboarding.setState({ wizardOpen: true, step: 'packs' })
    props.onPrimary()
    useOnboarding.getState().closeWizard()
    await flush()
    expect(useOnboarding.getState().step).toBe('packs')
    expect(useOnboarding.getState().wizardOpen).toBe(false)
  })

  it('« 100 % local » : de l’écran 2 à l’écran 5, qui note les outils choisis', async () => {
    const props = containerProps()
    useSettings.setState({ networkMode: 'local' })
    h.applyResult = applied()
    useOnboarding.setState({ wizardOpen: true, step: 'packs' })
    props.onPrimary()
    await flush()
    expect(useOnboarding.getState().step).toBe('done')
    expect(useOnboarding.getState().completedAt).toEqual(expect.any(Number))
  })

  it('Précédent, Suivant, Passer ; l’arrivée sur l’écran 5 appelle complete()', () => {
    const props = containerProps()
    useOnboarding.setState({ wizardOpen: true, step: 'env' })
    props.onBack()
    expect(useOnboarding.getState().step).toBe('packs')
    useOnboarding.setState({ step: 'env' })
    props.onPrimary()
    expect(useOnboarding.getState().step).toBe('addons')
    expect(useOnboarding.getState().completedAt).toBeNull()
    props.onPrimary()
    expect(useOnboarding.getState().step).toBe('done')
    expect(useOnboarding.getState().completedAt).toEqual(expect.any(Number))
    expect(h.applyCalls).toBe(0)
  })

  it('Terminer ferme ; Ouvrir le Market ferme l’assistant puis ouvre le Market', () => {
    const props = containerProps({ step: 'done' })
    useOnboarding.setState({ wizardOpen: true, step: 'done' })
    props.onPrimary()
    expect(useOnboarding.getState().wizardOpen).toBe(false)
    useOnboarding.setState({ wizardOpen: true, step: 'done' })
    props.onOpenMarket()
    expect(useOnboarding.getState().wizardOpen).toBe(false)
    expect(useMarket.getState().open).toBe(true)
  })
})

describe('clavier : Maj+Tab depuis le titre reste dans l’assistant (B1)', () => {
  it('sur chaque écran, le titre renvoie Maj+Tab au dernier focalisable du cadre ; Tab seul passe', () => {
    for (const step of NETWORK) {
      const modal = probe(OnboardingView, viewProps({ step })) as ReactElement<{
        titleContent: ReactElement<{ onKeyDown?: (event: unknown) => void }>
      }>
      const handler = modal.props.titleContent.props.onKeyDown
      expect(typeof handler, step).toBe('function')
      const first = { getClientRects: () => [{}], focus: vi.fn() }
      const last = { getClientRects: () => [{}], focus: vi.fn() }
      const frame = { querySelectorAll: () => [first, last] }
      const closest = vi.fn(() => frame)
      const event = {
        key: 'Tab',
        shiftKey: true,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault: vi.fn(),
        currentTarget: { closest }
      }
      handler?.(event)
      expect(closest).toHaveBeenCalledWith('.cm-modal')
      expect(event.preventDefault).toHaveBeenCalledTimes(1)
      expect(last.focus).toHaveBeenCalledTimes(1)
      expect(first.focus).not.toHaveBeenCalled()
      // Tab seul : le navigateur passe au bouton ✕, dans le cadre ; rien n'est intercepté.
      const forward = { ...event, shiftKey: false, preventDefault: vi.fn() }
      handler?.(forward)
      expect(forward.preventDefault).not.toHaveBeenCalled()
      expect(last.focus).toHaveBeenCalledTimes(1)
    }
  })
})

describe('garde-fous lus dans les sources', () => {
  const SRC = resolve(__dirname, '../src/renderer/src')
  const DIR = resolve(SRC, 'components/onboarding')
  const read = (path: string): string => readFileSync(path, 'utf8')
  const files = readdirSync(DIR).filter((name) => /\.(tsx?|css)$/.test(name))
  const OWN = ['OnboardingDialog.tsx', 'OnboardingWelcome.tsx', 'OnboardingDone.tsx', 'onboardingUi.ts']

  it('le dossier est lu', () => {
    for (const name of [...OWN, 'onboarding.css']) expect(files).toContain(name)
  })

  it('fermer n’annule rien : ni cancelSetup( ni cancelInstall( (sauf la file des add-ons)', () => {
    for (const name of files) {
      const text = read(resolve(DIR, name))
      expect(text, name).not.toContain('cancelSetup(')
      // cancelAddons (onboardingAddons.ts) est le seul « Annuler » de l'assistant : bouton de la file.
      if (name !== 'onboardingAddons.ts') expect(text, name).not.toContain('cancelInstall(')
    }
  })

  it('D26 : ni mode réseau, ni profil d’organisation, ni acceptation du rappel OPSEC', () => {
    const forbidden = ['setNetworkMode', 'setModeDraft', 'modulesSetNetworkAllowed', 'parseOrgProfile', 'acknowledgeOpsec']
    const sources = [...files.map((name) => resolve(DIR, name)), resolve(SRC, 'store/onboarding.ts')]
    for (const path of sources) {
      const text = read(path)
      for (const word of forbidden) expect(text, `${path} : ${word}`).not.toContain(word)
    }
  })

  it('décision n° 8 : le cadre et les écrans 1 et 5 ne sondent rien', () => {
    for (const name of OWN) {
      const text = read(resolve(DIR, name))
      for (const call of ['.refresh(', 'ensureLoaded', 'refreshStatus', 'modulesStatus', 'runSetup', 'refreshAll']) {
        expect(text, `${name} : ${call}`).not.toContain(call)
      }
    }
  })

  it('focus au titre à chaque écran ; ni autoFocus, ni « Entrée = Suivant »', () => {
    const dialog = read(resolve(DIR, 'OnboardingDialog.tsx'))
    expect(dialog).toMatch(/titleRef\.current\?\.focus\(\{ preventScroll: true \}\)[\s\S]*?\}, \[step\]\)/)
    expect(dialog).toContain('onClose={props.onLater}')
    expect(dialog).toContain('onLater={closeWizard}')
    expect(dialog).toContain("useSettings((s) => s.networkMode === 'local')")
    for (const name of OWN) {
      const text = read(resolve(DIR, name))
      expect(text, name).not.toContain('autoFocus')
      expect(text, name).not.toMatch(/keydown|'Enter'|"Enter"/)
      // Un seul écouteur de clavier dans l'assistant : Maj+Tab sur le titre (B1).
      expect(text.split('onKeyDown').length - 1, name).toBe(name === 'OnboardingDialog.tsx' ? 1 : 0)
    }
    expect(dialog).toMatch(/<span\s+key=\{step\}\s+ref=\{titleRef\}[^>]*onKeyDown=\{onTitleKeyDown\}/)
  })

  it('fermeture : un focus perdu sur <body> revient au bouton « Outils de recherche » (OUV-3, B8)', () => {
    const dialog = read(resolve(DIR, 'OnboardingDialog.tsx'))
    // Toutes les voies de fermeture : l'effet suit `open`, pas un bouton en particulier.
    expect(dialog).toMatch(
      /useEffect\(\(\) => \{[\s\S]*?requestAnimationFrame\(\(\) => \{?\s*returnFocusHome\(document\)[\s\S]*?\}, \[open\]\)/
    )
    expect(dialog).toContain('cancelAnimationFrame(')
  })
})

describe('mise en page (onboarding.css) : tient à 680 × 430', () => {
  const CSS = readFileSync(resolve(__dirname, '../src/renderer/src/components/onboarding/onboarding.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\r\n/g, '\n')
  /** Corps de la règle (premier niveau) dont le sélecteur est exactement `selector`. */
  const rule = (css: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? ''
  }
  /** Contenu d'un bloc `@media <condition> { … }`. */
  const media = (css: string, condition: string): string => {
    const head = `@media ${condition} {`
    const start = css.indexOf(head)
    if (start < 0) return ''
    let depth = 0
    for (let i = start + head.length - 1; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) return css.slice(start + head.length, i)
    }
    return ''
  }

  it('hauteur fixe dans la marge de la modale, corps qui défile', () => {
    expect(rule(CSS, '.ob-modal')).toMatch(/height:\s*min\(560px, calc\(100vh - 2 \* var\(--cm-modal-gy, 36px\)\)\)/)
    const body = rule(CSS, '.ob-modal .cm-modal__body')
    expect(body).toMatch(/flex:\s*1/)
    expect(body).toMatch(/min-height:\s*0/)
  })

  it('fenêtre basse : en-tête, corps et pied resserrés, rien de masqué', () => {
    const short = media(CSS, '(max-height: 520px)')
    expect(short).toMatch(/\.ob-modal \.cm-modal__header\s*\{[^}]*padding:\s*10px 12px 4px/)
    expect(short).toMatch(/\.ob-modal \.cm-modal__body\s*\{[^}]*padding:\s*4px 12px 10px/)
    expect(short).toMatch(/\.ob-modal \.cm-modal__footer\s*\{[^}]*padding:\s*8px 12px/)
    expect(media(CSS, '(max-width: 760px)')).toMatch(/\.ob-footer\s*\{/)
    expect(CSS).not.toMatch(/display:\s*none|visibility:\s*hidden/)
  })

  it('pied qui passe à la ligne ; annonce lue seulement par les lecteurs d’écran', () => {
    expect(rule(CSS, '.ob-footer')).toMatch(/flex-wrap:\s*wrap/)
    expect(rule(CSS, '.ob-footer__left')).toMatch(/margin-right:\s*auto/)
    const sr = rule(CSS, '.ob-sr')
    expect(sr).toMatch(/clip:\s*rect\(0 0 0 0\)/)
    expect(sr).toMatch(/position:\s*absolute/)
    expect(rule(CSS, '.ob-steptitle')).toMatch(/outline:\s*none/)
  })
})
