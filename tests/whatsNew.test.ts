/**
 * v2.0 (T-0017, L9) — fenêtre « Nouveautés 2.0 » et entrées de l'assistant des outils de recherche.
 *
 * Rendu HTML statique (renderToStaticMarkup, pas de DOM sous Node) :
 *  - la fenêtre : fermée = rien ; ouverte = titre, 5 lignes sans nombre, « Revoir le tutoriel »,
 *    et « Choisir mes outils de recherche » seulement si `canChooseTools` (jamais pour un visiteur) ;
 *  - ses boutons : le tutoriel (fenêtre d'entrée, après fermeture) et l'assistant (qui ferme les
 *    Nouveautés et le Market), appelés sans DOM par la sonde `Probe` ; ✕ et Échap, avec un
 *    document simulé (focus rendu à « Outils de recherche » s'il est perdu, OUV-3) ;
 *  - lecture des sources : App (action de menu, gardes dont Paramètres ouverts et présentation
 *    du tutoriel, OUV-1 et OUV-2 ; montage, premier lancement), Paramètres › À propos (via
 *    « Annuler », aide des licences MAIN-3), bouton « Par pack… » du Market, MarketDialog
 *    intact, barre du Catalogue qui passe à la ligne (B3, market.css).
 * En rendu statique, zustand lit l'état INITIAL du store : on le change le temps du rendu.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { WhatsNewDialog, closeWhatsNewDialog } from '@/components/onboarding/WhatsNewDialog'
import { WHATS_NEW_LINE_KEYS } from '@/components/onboarding/onboardingUi'
import { useOnboarding } from '@/store/onboarding'
import { useTutorial } from '@/store/tutorial'
import { useMarket } from '@/store/market'
import { setLocale } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const DICTS = { fr, en, pl } as const
const source = (path: string): string => readFileSync(resolve(__dirname, '..', path), 'utf8').replace(/\r\n/g, '\n')

/** Échappement de renderToStaticMarkup (texte et attributs). */
function html(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
}

/** Rend la fenêtre avec l'état initial « ouverte » (ou non). */
function render(canChooseTools: boolean, open = true): string {
  const initial = useOnboarding.getInitialState()
  initial.whatsNewOpen = open
  try {
    return renderToStaticMarkup(createElement(WhatsNewDialog, { canChooseTools }))
  } finally {
    initial.whatsNewOpen = false
  }
}

/** L'élément rendu par la fenêtre (la Modal et ses props), pour appeler un `onClick` sans DOM. */
function dialogElement(canChooseTools: boolean): ReactElement<{
  title: string
  onClose: () => void
  footer: ReactNode
}> {
  let element: ReactNode = null
  const initial = useOnboarding.getInitialState()
  initial.whatsNewOpen = true
  function Probe(): ReactElement | null {
    element = WhatsNewDialog({ canChooseTools })
    return null
  }
  try {
    renderToStaticMarkup(createElement(Probe))
  } finally {
    initial.whatsNewOpen = false
  }
  expect(isValidElement(element)).toBe(true)
  return element as unknown as ReactElement<{ title: string; onClose: () => void; footer: ReactNode }>
}

/** Bouton du pied de fenêtre repéré par `data-ob`. */
function footerButton(footer: ReactNode, id: string): ReactElement<{ onClick: () => void; title?: string }> | null {
  if (Array.isArray(footer)) {
    for (const child of footer) {
      const found = footerButton(child, id)
      if (found) return found
    }
    return null
  }
  if (!isValidElement<{ children?: ReactNode; 'data-ob'?: string }>(footer)) return null
  if (footer.type === 'button' && footer.props['data-ob'] === id) {
    return footer as unknown as ReactElement<{ onClick: () => void; title?: string }>
  }
  return footerButton(footer.props.children, id)
}

function resetStores(): void {
  useOnboarding.setState({ whatsNewOpen: false, wizardOpen: false, step: 'welcome' })
  useTutorial.setState({ introOpen: false, active: false })
  useMarket.setState({ canEdit: true, open: false })
}

beforeEach(resetStores)
afterEach(() => {
  vi.unstubAllGlobals()
  resetStores()
  setLocale('fr')
})

describe('Nouveautés 2.0 — la fenêtre', () => {
  it('fermée : rien n’est rendu', () => {
    expect(render(true, false)).toBe('')
  })

  for (const locale of ['fr', 'en', 'pl'] as const) {
    it(`ouverte : titre, cinq lignes et boutons dans la langue (${locale})`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const page = render(true)
      const title = html(dict['onboarding.whatsNew.title'])
      expect(page).toContain(`aria-label="${title}"`)
      expect(page).toContain(`<h2 class="cm-modal__title">${title}</h2>`)
      const items = [...page.matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1])
      expect(items).toEqual(WHATS_NEW_LINE_KEYS.map((key) => html(dict[key])))
      expect(items).toHaveLength(5)
      expect(page).toContain(`title="${html(dict['onboarding.whatsNew.tutorialHint'])}"`)
      expect(page).toContain(html(dict['settings.aboutTutorial']))
      expect(page).toContain(html(dict['onboarding.chooseTools']))
    })
  }

  it('les lignes : non vides, sans paramètre, sans nombre, sans promesse « reste sur ce poste »', () => {
    for (const [locale, dict] of Object.entries(DICTS)) {
      for (const key of WHATS_NEW_LINE_KEYS) {
        const text = dict[key]
        expect(text, `${locale} ${key}`).toMatch(/\S/)
        expect(text, `${locale} ${key}`).not.toMatch(/[{}]/)
        // Le nom du mode (« 100 % local », “100% local”) n'est pas un nombre de fonctions.
        expect(text.replace(/100\s?%\s?local/g, ''), `${locale} ${key}`).not.toMatch(/\d/)
        expect(text, `${locale} ${key}`).not.toMatch(/rest(e|ent) sur (ce|votre) poste/i)
      }
    }
  })

  it('sans droit (visiteur) : pas de bouton vers l’assistant, le tutoriel reste', () => {
    const page = render(false)
    expect(page).not.toContain(html(fr['onboarding.chooseTools']))
    expect(page).not.toContain('data-ob="whats-new-tools"')
    expect(page).toContain('data-ob="whats-new-tutorial"')
    expect(page).not.toContain('lucide-store')
  })
})

describe('Nouveautés 2.0 — les boutons', () => {
  it('✕ et Échap : `onClose` stable, qui ferme puis rend le focus à « Outils de recherche » s’il est perdu (OUV-3)', () => {
    // Référence stable (Échap est écouté sur `window`) : la même à chaque rendu.
    const onClose = dialogElement(true).props.onClose
    expect(onClose).toBe(closeWhatsNewDialog)
    expect(dialogElement(false).props.onClose).toBe(onClose)

    // Pas de DOM sous Node : un document et des images (frames) simulés.
    const body = { tag: 'body' }
    const doc: { body: unknown; activeElement: unknown; querySelector: (selector: string) => unknown } = {
      body,
      activeElement: body,
      querySelector: (selector) => (selector === '[data-ob="home-tools"]' ? { focus: () => focused.push('tools') } : null)
    }
    const focused: string[] = []
    const frames: Array<() => void> = []
    vi.stubGlobal('document', doc)
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
    const nextFrame = (): void => frames.splice(0).forEach((callback) => callback())

    // Focus retombé sur <body> (carte masquée, ouverture par le menu…) : repli sur le bouton.
    useOnboarding.setState({ whatsNewOpen: true })
    onClose()
    expect(useOnboarding.getState().whatsNewOpen).toBe(false)
    expect(focused).toEqual([]) // pas avant le rendu : la Modal rend d'abord le focus à qui l'a ouverte
    nextFrame()
    expect(focused).toEqual(['tools'])

    // Un élément qui a repris le focus (celui qui avait ouvert la fenêtre) le garde.
    doc.activeElement = { tag: 'button' }
    useOnboarding.setState({ whatsNewOpen: true })
    onClose()
    nextFrame()
    expect(focused).toEqual(['tools'])
    expect(useOnboarding.getState().whatsNewOpen).toBe(false)

    // Sur un tableau (pas de bouton « Outils de recherche ») : rien, sans erreur.
    doc.activeElement = body
    doc.querySelector = () => null
    onClose()
    expect(() => nextFrame()).not.toThrow()
    expect(focused).toEqual(['tools'])
  })

  it('« Revoir le tutoriel » ferme la fenêtre puis propose le tutoriel, sans le démarrer', () => {
    const button = footerButton(dialogElement(true).props.footer, 'whats-new-tutorial')
    expect(button).not.toBeNull()
    useOnboarding.setState({ whatsNewOpen: true })
    button?.props.onClick()
    expect(useOnboarding.getState().whatsNewOpen).toBe(false)
    expect(useTutorial.getState().introOpen).toBe(true)
    expect(useTutorial.getState().active).toBe(false)
    expect(useOnboarding.getState().wizardOpen).toBe(false)
  })

  it('« Choisir mes outils de recherche » ouvre l’assistant à l’écran 1 et ferme les Nouveautés et le Market', () => {
    const button = footerButton(dialogElement(true).props.footer, 'whats-new-tools')
    expect(button).not.toBeNull()
    useOnboarding.setState({ whatsNewOpen: true, step: 'env' })
    useMarket.setState({ open: true })
    button?.props.onClick()
    expect(useOnboarding.getState().wizardOpen).toBe(true)
    expect(useOnboarding.getState().step).toBe('welcome')
    expect(useOnboarding.getState().whatsNewOpen).toBe(false)
    expect(useMarket.getState().open).toBe(false)
  })

  it('sans droit, le bouton n’existe pas — et l’assistant refuse de toute façon', () => {
    expect(footerButton(dialogElement(false).props.footer, 'whats-new-tools')).toBeNull()
    const button = footerButton(dialogElement(true).props.footer, 'whats-new-tools')
    useMarket.setState({ canEdit: false })
    useOnboarding.setState({ whatsNewOpen: true })
    button?.props.onClick()
    expect(useOnboarding.getState().wizardOpen).toBe(false)
  })
})

describe('App — action de menu, montage, premier lancement', () => {
  const app = source('src/renderer/src/App.tsx')

  it('« Aide › Nouveautés 2.0 » : ignorée sans profil, pour un visiteur, sous les Paramètres ou la présentation du tutoriel', () => {
    const start = app.indexOf("action === 'open-whats-new'")
    expect(start).toBeGreaterThan(0)
    const branch = app.slice(start, app.indexOf('} else if', start))
    const open = branch.indexOf('openWhatsNew()')
    expect(open).toBeGreaterThan(0)
    // La garde entière, avant l'ouverture.
    const guard = branch.slice(branch.indexOf('useSettings.getState().profile'), open)
    expect(guard).toContain('useSettings.getState().profile &&')
    expect(guard).toContain('useMarket.getState().canEdit &&')
    // OUV-1 : Paramètres ouverts (Échap fermerait les deux) ou présentation du tutoriel ouverte.
    expect(guard).toContain('!settingsOpenRef.current &&')
    expect(guard).toContain('!useTutorial.getState().introOpen')
    // La référence suit l'état à chaque rendu (l'effet du menu n'est branché qu'une fois).
    expect(app).toContain('const settingsOpenRef = useRef(false)\n  settingsOpenRef.current = settingsOpen\n')
    // Les Paramètres ne sont pas fermés d'ici : l'aperçu du thème et de la langue resterait appliqué.
    expect(branch).not.toContain('setSettingsOpen(')
  })

  it('« Fichier › Paramètres » : ignorée sans profil (sous ProfileSetup), avant toute fermeture (OUV-2)', () => {
    const start = app.indexOf("action === 'open-settings'")
    expect(start).toBeGreaterThan(0)
    const branch = app.slice(start, app.indexOf("action === 'open-market'", start))
    const guard = branch.indexOf('if (!useSettings.getState().profile) return')
    expect(guard).toBeGreaterThan(0)
    expect(guard).toBeLessThan(branch.indexOf('useMarket.getState().closeMarket()'))
    expect(guard).toBeLessThan(branch.indexOf('closeWizard()'))
    expect(guard).toBeLessThan(branch.indexOf('setSettingsOpen(true)'))
  })

  it('Paramètres et Market (menu) ferment d’abord les Nouveautés et l’assistant', () => {
    const settings = app.indexOf("action === 'open-settings'")
    const market = app.indexOf("action === 'open-market'")
    const whatsNew = app.indexOf("action === 'open-whats-new'")
    expect(settings).toBeGreaterThan(0)
    expect(market).toBeGreaterThan(settings)
    expect(whatsNew).toBeGreaterThan(market)
    const settingsBranch = app.slice(settings, market)
    expect(settingsBranch).toContain('useOnboarding.getState().closeWhatsNew()')
    expect(settingsBranch).toContain('useOnboarding.getState().closeWizard()')
    expect(settingsBranch.indexOf('closeWhatsNew()')).toBeLessThan(settingsBranch.indexOf('setSettingsOpen(true)'))
    const marketBranch = app.slice(market, whatsNew)
    expect(marketBranch).toContain('useOnboarding.getState().closeWhatsNew()')
    expect(marketBranch).toContain('useOnboarding.getState().closeWizard()')
    expect(marketBranch.indexOf('closeWizard()')).toBeLessThan(marketBranch.indexOf('openMarket()'))
  })

  it('assistant et Nouveautés montés juste après le Market, avant les mises à jour et le tutoriel', () => {
    const market = app.indexOf('{marketOpen && <MarketDialog />}')
    const wizard = app.indexOf('<OnboardingDialog />')
    const whatsNew = app.indexOf('<WhatsNewDialog canChooseTools={marketAllowed} />')
    expect(market).toBeGreaterThan(0)
    expect(wizard).toBeGreaterThan(market)
    expect(whatsNew).toBeGreaterThan(wizard)
    expect(app.indexOf('<UpdatePopup')).toBeGreaterThan(whatsNew)
    expect(app.indexOf('{tutorialIntroOpen && <TutorialIntro />}')).toBeGreaterThan(whatsNew)
    // Le premier rendu sans profil (ProfileSetup) ne les monte pas.
    expect(app.indexOf('<OnboardingDialog />')).toBeGreaterThan(app.indexOf('<ProfileSetup />'))
  })

  it('rôle passé à visiteur : l’assistant et les Nouveautés se referment', () => {
    const start = app.indexOf('if (marketAllowed) return')
    expect(start).toBeGreaterThan(0)
    const effect = app.slice(start, app.indexOf('}, [marketAllowed])', start))
    expect(effect).toContain('onboarding.closeWizard()')
    expect(effect).toContain('onboarding.closeWhatsNew()')
  })
})

describe('Paramètres › À propos, et Market', () => {
  const settings = source('src/renderer/src/components/home/SettingsDialog.tsx')

  it('« Choisir mes outils de recherche » passe par « Annuler » (aperçu restauré), jamais pour un visiteur', () => {
    const start = settings.indexOf('const chooseTools = (): void => {')
    expect(start).toBeGreaterThan(0)
    const body = settings.slice(start, settings.indexOf('\n  }', start))
    expect(body).toContain('handleCancel()')
    expect(body.indexOf('handleCancel()')).toBeLessThan(body.indexOf('useOnboarding.getState().openWizard()'))
    expect(body).not.toContain('onClose()')
    expect(settings).toContain('const canChooseTools = useMarket((state) => state.canEdit)')
    expect(settings).toContain('{canChooseTools && (')
    expect(settings).toContain("t('onboarding.chooseTools')")
    expect(settings).toContain("t('onboarding.about.chooseToolsHint')")
  })

  it('« Licences » : canal sans argument, refus ou absence signalés', () => {
    const start = settings.indexOf('const openLicenses = async (): Promise<void> => {')
    expect(start).toBeGreaterThan(0)
    const body = settings.slice(start, settings.indexOf('\n  }', start))
    expect(body).toContain('window.cosint.openLicenses()')
    expect(body).toContain("typeof window.cosint?.openLicenses === 'function'")
    expect(body).toContain('catch')
    expect(body).toContain("pushToast(t('onboarding.about.licensesShowError'), 'error')")
    expect(settings).toContain("t('onboarding.about.licenses')")
    // MAIN-3 : l'aide renvoie à THIRD_PARTY.md (Electron et Chromium ne sont pas dans resources) ;
    // depuis le 10/12, le fichier est montré dans son dossier, jamais ouvert.
    expect(settings).toContain("t('onboarding.about.licensesHintFolder')")
    for (const old of ['licensesHint', 'licensesHintWhere', 'licensesError']) {
      expect(settings).not.toContain(`t('onboarding.about.${old}')`)
    }
  })

  it('« Par pack… » ouvre l’assistant (qui ferme le Market) ; MarketDialog n’est pas touché', () => {
    const toolbar = source('src/renderer/src/components/modules/market/MarketToolbar.tsx')
    expect(toolbar).toContain('onClick={() => useOnboarding.getState().openWizard()}')
    expect(toolbar).toContain("t('onboarding.market.byPack')")
    expect(toolbar).toContain("t('onboarding.market.byPackHint')")
    expect(toolbar).not.toMatch(/\bStore\b/)
    const dialog = source('src/renderer/src/components/modules/market/MarketDialog.tsx')
    expect(dialog).not.toContain('useOnboarding')
    expect(dialog).not.toContain('onboarding.market')
  })

  it('B3 : avec « Par pack… », la barre du Catalogue passe à la ligne à toute largeur', () => {
    const css = source('src/renderer/src/components/modules/market/market.css').replace(/\/\*[\s\S]*?\*\//g, '')
    // Règle de premier niveau (hors @media) : entre 761 et ~865 px, la barre débordait.
    const base = /(^|\})\s*\.bd-market__toolbar\s*\{([^}]*)\}/.exec(css)?.[2] ?? ''
    expect(base).toMatch(/display:\s*flex/)
    expect(base).toMatch(/flex-wrap:\s*wrap/)
    // Sous 900 px : la recherche prend toute la largeur, sur sa propre ligne, et les commandes
    // passent ensemble à la ligne (contrôle à l'écran du 10/12 : sans cela, le bouton du dossier
    // restait seul sur la seconde ligne entre ~761 et ~820 px, ~895 px en polonais).
    const start = css.indexOf('@media (max-width: 900px) {')
    expect(start).toBeGreaterThan(0)
    const narrow = css.slice(start, css.indexOf('@media', start + 1))
    const search = /\.bd-market__searchwrap\s*\{([^}]*)\}/.exec(narrow)?.[1] ?? ''
    expect(search).toMatch(/flex-basis:\s*100%/)
    expect(search).toMatch(/max-width:\s*none/)
  })

  it('la fenêtre ne touche ni au réseau ni au rappel OPSEC, n’annule rien, ne sonde rien', () => {
    const dialog = source('src/renderer/src/components/onboarding/WhatsNewDialog.tsx')
    for (const forbidden of [
      'setNetworkMode',
      'setModeDraft',
      'modulesSetNetworkAllowed',
      'parseOrgProfile',
      'acknowledgeOpsec',
      'cancelSetup(',
      'cancelInstall(',
      'ensureLoaded',
      'refresh('
    ]) {
      expect(dialog, forbidden).not.toContain(forbidden)
    }
  })
})
