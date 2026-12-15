/**
 * v2.0 (I22) — bouton Market de l'écran d'accueil.
 * Rendu HTML statique (renderToStaticMarkup) : présence, place et textes du bouton dans les
 * trois langues ; absence quand le parent ne fournit pas l'action (visiteur) ; le clic appelle
 * l'action reçue. Le branchement dans App.tsx se lit dans la source (pas de DOM sous Node).
 *
 * v2.0 (T-0017, L9) — bouton « Outils de recherche » (icône Boxes, pastille tant que les outils
 * n'ont jamais été choisis) et carte « Nouveau en 2.0 » : mêmes contrôles (présence, place,
 * textes en trois langues, absence pour un visiteur, clics), et leur branchement dans App.tsx.
 * OUV-3/B8 : repère `data-ob="home-tools"` du bouton, et « Masquer » de la carte qui lui rend le
 * focus (document simulé : pas de DOM sous Node).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HOME_TOOLS_SELECTOR, HomeScreen, focusHomeTools } from '@/components/home/HomeScreen'
import { useTutorial } from '@/store/tutorial'
import { setLocale, type Locale } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const noop = (): void => undefined

type HomeProps = Parameters<typeof HomeScreen>[0]

function props(overrides: Partial<HomeProps>): HomeProps {
  return {
    branding: null,
    onCreate: noop,
    onJoin: noop,
    onImport: noop,
    onOpen: noop,
    onDelete: noop,
    onOpenSettings: noop,
    ...overrides
  }
}

function home(onOpenMarket?: () => void): string {
  return renderToStaticMarkup(createElement(HomeScreen, props({ onOpenMarket })))
}

/** L'arbre d'éléments rendu par l'accueil, pour appeler un `onClick` sans DOM. */
function homeTree(overrides: Partial<HomeProps>): ReactNode {
  let tree: ReactNode = null
  function Probe(): ReactElement {
    const element = HomeScreen(props(overrides))
    tree = element
    return element
  }
  renderToStaticMarkup(createElement(Probe))
  return tree
}

/** Le premier élément qui porte cette infobulle. */
function byTitle(node: ReactNode, title: string): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = byTitle(child, title)
      if (found) return found
    }
    return null
  }
  if (!isValidElement<{ title?: string; children?: ReactNode }>(node)) return null
  if (node.type === 'button' && node.props.title === title) return node
  return byTitle(node.props.children, title)
}

const EXPECTED: Record<Locale, { label: string; title: string }> = {
  fr: { label: 'Market', title: 'Ouvrir le Market : add-ons et modules' },
  en: { label: 'Market', title: 'Open the Market: add-ons and modules' },
  pl: { label: 'Market', title: 'Otwórz Market: dodatki i moduły' }
}

afterEach(() => {
  vi.unstubAllGlobals()
  setLocale('fr')
})

/** Pas de DOM sous Node : un document simulé, dont le bouton « Outils de recherche » note ses focus. */
function fakeDocument(withTools = true) {
  const body = { tag: 'body' }
  const focused: unknown[] = []
  const queries: string[] = []
  const doc = {
    body,
    activeElement: body as unknown,
    querySelector: (selector: string) => {
      queries.push(selector)
      return withTools ? { focus: (options?: unknown) => focused.push(options) } : null
    }
  }
  vi.stubGlobal('document', doc)
  return { doc, body, focused, queries }
}

describe('accueil — bouton Market', () => {
  for (const locale of ['fr', 'en', 'pl'] as const) {
    it(`présent avec son libellé et son infobulle (${locale})`, () => {
      setLocale(locale)
      const html = home(noop)
      expect(html).toContain(`<button class="hm-action" title="${EXPECTED[locale].title}">`)
      expect(html).toContain('lucide-store')
      expect(html).toContain(`<span class="hm-action__label">${EXPECTED[locale].label}</span>`)
    })
  }

  it('dans le pied de la barre latérale, entre « Tutoriel » et « Paramètres »', () => {
    const html = home(noop)
    const foot = html.indexOf('hm-side__foot')
    const tutorial = html.indexOf('tu-launch')
    const market = html.indexOf('lucide-store')
    const settings = html.indexOf('lucide-settings')
    expect(foot).toBeGreaterThan(-1)
    expect(tutorial).toBeGreaterThan(foot)
    expect(market).toBeGreaterThan(tutorial)
    expect(settings).toBeGreaterThan(market)
    // Une seule entrée Market, et aucune ancre de tutoriel dessus (de sa balise à son icône).
    expect(html.split('lucide-store').length - 1).toBe(1)
    expect(html.slice(html.lastIndexOf('<button', market), market)).not.toContain('data-tut')
  })

  it('reste affiché pendant le parcours guidé', () => {
    // En rendu statique, zustand lit l'état INITIAL du store : c'est lui qu'on change, le temps du rendu.
    const initial = useTutorial.getInitialState()
    initial.active = true
    try {
      const html = home(noop)
      expect(html).not.toContain('tu-launch') // le parcours est bien pris en compte
      expect(html).toContain('lucide-store')
      expect(html).toContain('lucide-settings')
    } finally {
      initial.active = false
    }
  })

  it('le clic ouvre le Market, et rien d’autre', () => {
    const calls: string[] = []
    const tree = homeTree({
      onOpenMarket: () => calls.push('market'),
      onOpenSettings: () => calls.push('settings')
    })
    const button = byTitle(tree, EXPECTED.fr.title)
    expect(button).not.toBeNull()
    ;(button as ReactElement<{ onClick: () => void }>).props.onClick()
    expect(calls).toEqual(['market'])
  })

  it('absent quand le parent ne fournit pas l’action (visiteur)', () => {
    const html = home()
    expect(html).not.toContain('lucide-store')
    expect(html).not.toContain(EXPECTED.fr.title)
    // Le reste de la barre ne bouge pas.
    expect(html).toContain('tu-launch')
    expect(html).toContain('lucide-settings')
  })

  it('textes présents et non vides dans les trois dictionnaires', () => {
    for (const dict of [fr, en, pl]) {
      expect(dict['home.market']).toBeTruthy()
      expect(dict['home.marketTitle']).toBeTruthy()
    }
  })

  it('App : le bouton suit le droit du Market et ouvre la fenêtre existante', () => {
    const app = readFileSync(resolve(__dirname, '../src/renderer/src/App.tsx'), 'utf8')
    expect(app).toContain('const marketAllowed = useMarket((state) => state.canEdit)')
    expect(app).toContain('onOpenMarket={marketAllowed ? () => useMarket.getState().openMarket() : undefined}')
  })
})

/** Échappement de renderToStaticMarkup (texte et attributs). */
function html(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
}

/** Texte brut d'un sous-arbre d'éléments (chaînes et nombres seulement). */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (!isValidElement<{ children?: ReactNode }>(node)) return ''
  return textOf(node.props.children)
}

/** Tous les boutons de l'arbre rendu par l'accueil, dans l'ordre. */
function buttonsOf(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) buttonsOf(child, found)
    return found
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return found
  if (node.type === 'button') found.push(node)
  buttonsOf(node.props.children, found)
  return found
}

const DICTS = { fr, en, pl } as const

describe('accueil — bouton « Outils de recherche » (T-0017)', () => {
  for (const locale of ['fr', 'en', 'pl'] as const) {
    it(`présent avec son libellé et son infobulle (${locale})`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const page = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenMarket: noop, onOpenTools: noop })))
      // `data-ob="home-tools"` : repère stable du bouton (retour du focus, OUV-3/B8).
      expect(page).toContain(
        `<button class="hm-action hm-action--tools" title="${html(dict['onboarding.home.toolsHint'])}" data-ob="home-tools">`
      )
      expect(page).toContain(`<span class="hm-action__label">${html(dict['onboarding.home.tools'])}</span>`)
      expect(page).toContain('lucide-boxes')
    })
  }

  it('entre « Tutoriel » et « Market », icône Boxes, jamais Store ni ancre de tutoriel', () => {
    const page = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenMarket: noop, onOpenTools: noop })))
    const tutorial = page.indexOf('tu-launch')
    const tools = page.indexOf('hm-action--tools')
    const market = page.indexOf('lucide-store')
    const settings = page.indexOf('lucide-settings')
    expect(tutorial).toBeGreaterThan(page.indexOf('hm-side__foot'))
    expect(tools).toBeGreaterThan(tutorial)
    expect(market).toBeGreaterThan(tools)
    expect(settings).toBeGreaterThan(market)
    // Toujours une seule icône Store (celle du Market), une seule Boxes (sans la carte).
    expect(page.split('lucide-store').length - 1).toBe(1)
    expect(page.split('lucide-boxes').length - 1).toBe(1)
    const button = page.slice(page.lastIndexOf('<button', tools), page.indexOf('</button>', tools))
    expect(button).toContain('lucide-boxes')
    expect(button).not.toContain('lucide-store')
    expect(button).not.toContain('data-tut')
  })

  it('pastille et infobulle « pas encore choisis » tant que les outils ne l’ont jamais été', () => {
    const pending = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenTools: noop, toolsPending: true })))
    expect(pending).toContain('<span class="hm-action__dot" aria-hidden="true"></span>')
    expect(pending).toContain(
      `<button class="hm-action hm-action--tools" title="${html(fr['onboarding.home.toolsPending'])}" data-ob="home-tools">`
    )
    const chosen = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenTools: noop, toolsPending: false })))
    expect(chosen).not.toContain('hm-action__dot')
    expect(chosen).toContain(`title="${html(fr['onboarding.home.toolsHint'])}"`)
    // Sans la prop : pas de pastille (valeur par défaut).
    expect(renderToStaticMarkup(createElement(HomeScreen, props({ onOpenTools: noop })))).not.toContain('hm-action__dot')
  })

  it('le clic ouvre l’assistant, et rien d’autre', () => {
    const calls: string[] = []
    const tree = homeTree({
      onOpenTools: () => calls.push('tools'),
      onOpenMarket: () => calls.push('market'),
      onOpenSettings: () => calls.push('settings')
    })
    const button = byTitle(tree, fr['onboarding.home.toolsHint'])
    expect(button).not.toBeNull()
    ;(button as ReactElement<{ onClick: () => void }>).props.onClick()
    expect(calls).toEqual(['tools'])
  })

  it('absent quand le parent ne fournit pas l’action (visiteur), le reste ne bouge pas', () => {
    const page = renderToStaticMarkup(createElement(HomeScreen, props({ toolsPending: true })))
    expect(page).not.toContain('lucide-boxes')
    expect(page).not.toContain('hm-action--tools')
    expect(page).not.toContain('hm-action__dot')
    expect(page).not.toContain(html(fr['onboarding.home.tools']))
    expect(page).toContain('tu-launch')
    expect(page).toContain('lucide-settings')
  })
})

describe('accueil — carte « Nouveau en 2.0 » (T-0017)', () => {
  const card = (calls: string[] = []) => ({
    onChooseTools: () => calls.push('tools'),
    onWhatsNew: () => calls.push('whats-new'),
    onDismiss: () => calls.push('dismiss')
  })

  for (const locale of ['fr', 'en', 'pl'] as const) {
    it(`rendue avec son titre, sa phrase et ses trois boutons (${locale})`, () => {
      setLocale(locale)
      const dict = DICTS[locale]
      const page = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenTools: noop, newCard: card() })))
      expect(page).toContain('<section class="hm-news" aria-labelledby="hm-news-title">')
      expect(page).toContain(`<h2 id="hm-news-title" class="hm-news__title">${html(dict['onboarding.card.title'])}</h2>`)
      expect(page).toContain(`<p class="hm-news__body">${html(dict['onboarding.card.text'])}</p>`)
      expect(page).toContain(html(dict['onboarding.chooseTools']))
      expect(page).toContain(`${html(dict['onboarding.whatsNew.title'])}</button>`)
      expect(page).toContain(`title="${html(dict['onboarding.card.dismiss'])}"`)
      expect(page).toContain(`aria-label="${html(dict['onboarding.card.dismiss'])}"`)
    })
  }

  it('en tête de la zone principale, avant « Récents », sans icône Store ni ancre de tutoriel', () => {
    const page = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenMarket: noop, onOpenTools: noop, newCard: card() })))
    const main = page.indexOf('hm-main')
    const news = page.indexOf('hm-news')
    const head = page.indexOf('hm-head')
    expect(news).toBeGreaterThan(main)
    expect(head).toBeGreaterThan(news)
    const section = page.slice(news, page.indexOf('</section>', news))
    expect(section).not.toContain('lucide-store')
    expect(section).not.toContain('data-tut')
    expect(page.split('lucide-store').length - 1).toBe(1)
  })

  it('absente sans la prop (version déjà vue, premier lancement, visiteur : App décide)', () => {
    const page = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenTools: noop })))
    expect(page).not.toContain('hm-news')
    expect(page).not.toContain(html(fr['onboarding.card.title']))
  })

  it('chaque bouton appelle sa propre action', () => {
    const cases: Array<[string, string]> = [
      [fr['onboarding.chooseTools'], 'tools'],
      [fr['onboarding.whatsNew.title'], 'whats-new']
    ]
    for (const [label, expected] of cases) {
      const calls: string[] = []
      const tree = homeTree({ onOpenTools: () => calls.push('side-tools'), newCard: card(calls) })
      const button = buttonsOf(tree).find((b) => textOf(b) === label)
      expect(button, label).toBeDefined()
      ;(button as ReactElement<{ onClick: () => void }>).props.onClick()
      expect(calls, label).toEqual([expected])
    }
    const calls: string[] = []
    const dismiss = byTitle(homeTree({ newCard: card(calls) }), fr['onboarding.card.dismiss'])
    expect(dismiss).not.toBeNull()
    ;(dismiss as ReactElement<{ onClick: () => void }>).props.onClick()
    expect(calls).toEqual(['dismiss'])
  })

  it('« Masquer » rend le focus au bouton « Outils de recherche » : la carte part avec son bouton (OUV-3/B8)', () => {
    const calls: string[] = []
    const dismiss = byTitle(homeTree({ onOpenTools: noop, newCard: card(calls) }), fr['onboarding.card.dismiss'])
    expect(dismiss).not.toBeNull()
    // Au clic, le focus est encore sur « Masquer » (pas sur <body>) : le repli ne dépend pas de lui.
    const { doc, focused, queries } = fakeDocument()
    doc.activeElement = { tag: 'button' }
    ;(dismiss as ReactElement<{ onClick: () => void }>).props.onClick()
    expect(calls).toEqual(['dismiss'])
    expect(queries).toEqual(['[data-ob="home-tools"]'])
    expect(focused).toEqual([{ preventScroll: true }])
  })
})

describe('accueil — repli du focus sur « Outils de recherche » (T-0017, OUV-3/B8)', () => {
  it('le repère est celui que porte le bouton (contrat avec l’assistant)', () => {
    expect(HOME_TOOLS_SELECTOR).toBe('[data-ob="home-tools"]')
    const page = renderToStaticMarkup(createElement(HomeScreen, props({ onOpenTools: noop })))
    expect(page.split('data-ob="home-tools"').length - 1).toBe(1)
    // Pas de bouton pour un visiteur : pas de repère non plus.
    expect(renderToStaticMarkup(createElement(HomeScreen, props({})))).not.toContain('data-ob="home-tools"')
  })

  it('« seulement si perdu » : focus sur <body> ou nulle part, sinon l’élément focalisé le garde', () => {
    const { doc, focused } = fakeDocument()
    focusHomeTools(true)
    expect(focused).toHaveLength(1)
    doc.activeElement = null
    focusHomeTools(true)
    expect(focused).toHaveLength(2)
    doc.activeElement = { tag: 'button' }
    focusHomeTools(true)
    expect(focused).toHaveLength(2)
    // Sans condition (« Masquer ») : toujours.
    focusHomeTools()
    expect(focused).toHaveLength(3)
  })

  it('sans bouton (tableau ouvert, visiteur) ou sans document : rien, sans erreur', () => {
    const { focused, queries } = fakeDocument(false)
    expect(() => focusHomeTools(true)).not.toThrow()
    expect(queries).toEqual(['[data-ob="home-tools"]'])
    expect(focused).toEqual([])
    vi.unstubAllGlobals()
    expect(typeof document).toBe('undefined')
    expect(() => focusHomeTools()).not.toThrow()
  })
})

describe('App — branchement du bouton et de la carte (T-0017)', () => {
  const app = readFileSync(resolve(__dirname, '../src/renderer/src/App.tsx'), 'utf8')

  it('même droit que le Market : rien pour un visiteur', () => {
    expect(app).toContain('onOpenTools={marketAllowed ? () => void useOnboarding.getState().openWizard() : undefined}')
    expect(app).toContain('toolsPending={toolsNotChosen}')
    expect(app).toContain('const toolsNotChosen = useOnboarding(toolsPending)')
    expect(app).toContain('const newCardShown = useOnboarding(showNewCard)')
    expect(app).toContain('marketAllowed && newCardShown')
    expect(app).toContain('onChooseTools: () => void useOnboarding.getState().openWizard()')
    expect(app).toContain('onWhatsNew: () => useOnboarding.getState().openWhatsNew()')
    expect(app).toContain('onDismiss: () => useOnboarding.getState().dismissCard()')
  })

  it('premier lancement : consommé une fois l’accueil monté, dans la fenêtre propriétaire seulement', () => {
    expect(app).toContain('if (!settings.profile || board || !marketAllowed || !firstRunOwner) return')
    expect(app.split('consumeFirstRun()').length - 1).toBe(1)
    // Décision n° 8 : App n'ajoute aucune sonde (ni ensureLoaded, ni refresh du Market ou des modules).
    expect(app).not.toContain('ensureLoaded')
    expect(app).not.toMatch(/\.refresh\(/)
    expect(app.split('refreshStatus()').length - 1).toBe(1)
  })
})

/**
 * Fenêtre basse (zoom) : la barre latérale se resserre. Lecture des vraies règles de home.css ;
 * les hauteurs elles-mêmes se mesurent sur l'application (pas de mise en page sous Node).
 */
describe('accueil — barre latérale resserrée quand la hauteur manque', () => {
  const css = readFileSync(resolve(__dirname, '../src/renderer/src/components/home/home.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\r\n/g, '\n')
  const head = '@media (max-height: 520px) {'
  const start = css.indexOf(head)
  const block = start < 0 ? '' : css.slice(start + head.length, css.indexOf('\n}', start))
  const rules = [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: (match[1] as string).split(',').map((selector) => selector.trim()),
    body: match[2] as string
  }))
  /** Valeur de `property` pour ce sélecteur dans le bloc (la dernière écrite l'emporte). */
  const value = (selector: string, property: string): string | undefined =>
    rules
      .filter((rule) => rule.selectors.includes(selector))
      .map((rule) => new RegExp(`(?:^|;|\\s)${property}:\\s*([^;]+);`).exec(rule.body)?.[1]?.trim())
      .filter((found) => found !== undefined)
      .at(-1)

  it('resserre les espaces sous 520 px de haut (la fenêtre normale la plus petite en a 590)', () => {
    expect(start).toBeGreaterThan(-1)
    expect(value('.hm-side', 'gap')).toBe('var(--sp-3)')
    expect(value('.hm-side__note', 'margin-bottom')).toBe('var(--sp-1)')
  })

  it('la ligne « Tutoriel » garde la même hauteur que « Market » et « Paramètres »', () => {
    const rowPadding = value('.hm-side .hm-action', 'padding-block')
    expect(rowPadding).toBeDefined()
    expect(value('.hm-side__foot .tu-launch', 'padding-block')).toBe(rowPadding)
  })

  it('passe après les règles qu’elle remplace, et ne masque rien', () => {
    expect(start).toBeGreaterThan(css.indexOf('.hm-side__foot .tu-launch {'))
    expect(block).not.toMatch(/display:\s*none|visibility:\s*hidden/)
  })

  it('T-0017 : la carte « Nouveau en 2.0 » se resserre aussi, après sa règle de base', () => {
    expect(start).toBeGreaterThan(css.indexOf('.hm-news {'))
    expect(value('.hm-news', 'padding-block')).toBe('var(--sp-2)')
    expect(value('.hm-news', 'margin-bottom')).toBe('var(--sp-3)')
  })
})
