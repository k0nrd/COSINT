/**
 * v2.0 (résultats soignés, seconde revue P5) — contraste de TOUT le texte coloré de la
 * fenêtre de résultats et du corps de la fiche de résultats, calculé depuis les vrais
 * fichiers de style (styles/tokens.css, results/results.css), dans les deux thèmes.
 * Texte de 11 à 13 px : WCAG AA demande 4,5:1. Les couleurs sont relues dans les règles
 * (aucune paire codée ici) : changer un token ou une règle refait le calcul.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')
const TOKENS = strip(readFileSync(resolve(__dirname, '../src/renderer/src/styles/tokens.css'), 'utf8'))
const RESULTS = strip(readFileSync(resolve(__dirname, '../src/renderer/src/components/modules/results/results.css'), 'utf8'))

type Rgba = [number, number, number, number]
type Vars = Map<string, string>

interface Rule {
  selectors: string[]
  body: string
}

function rules(css: string): Rule[] {
  return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
    selectors: match[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')),
    body: match[2]
  }))
}

function declarations(body: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const decl of body.matchAll(/(--[\w-]+|[a-z-]+)\s*:\s*([^;]+);/g)) out.set(decl[1], decl[2].trim())
  return out
}

/** Variables d'un thème : bloc dont un sélecteur vaut exactement `selector`. */
function themeVars(selector: string): Vars {
  const rule = rules(TOKENS).find((r) => r.selectors.includes(selector))
  if (!rule) throw new Error(`bloc introuvable : ${selector}`)
  return declarations(rule.body)
}

const RESULT_RULES = rules(RESULTS)

/** Valeur de `property` dans la PREMIÈRE règle de results.css qui liste `selector` et la déclare. */
function ruleValue(selector: string, property: string): string | undefined {
  for (const rule of RESULT_RULES) {
    if (!rule.selectors.includes(selector)) continue
    const value = declarations(rule.body).get(property)
    if (value !== undefined) return value
  }
  return undefined
}

function hslToRgb(h: number, s: number, l: number): Rgba {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255, 1]
}

/** Couleur CSS → RGBA (hex, rgba, transparent, var(--x[, repli]), color-mix(in srgb, …), hsl(h s l)). */
function color(value: string, vars: Vars): Rgba {
  const v = value.trim()
  if (v === 'transparent' || v === 'none') return [0, 0, 0, 0]
  const variable = /^var\((--[\w-]+)(?:\s*,\s*([^)]+))?\)$/.exec(v)
  if (variable) {
    const resolved = vars.get(variable[1]) ?? variable[2]
    if (resolved === undefined) throw new Error(`variable inconnue : ${variable[1]}`)
    return color(resolved, vars)
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(v)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgba
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v)
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])]
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+)\)$/.exec(v)
  if (mix) {
    const p = Number(mix[2]) / 100
    const a = color(mix[1], vars)
    const b = color(mix[3], vars)
    if (b[3] === 0) return [a[0], a[1], a[2], a[3] * p]
    return [0, 1, 2].map((i) => a[i] * p + b[i] * (1 - p)).concat(1) as Rgba
  }
  const hsl = /^hsl\((.+)\)$/.exec(v)
  if (hsl) {
    // hsl(var(--rs-h, 220deg) var(--rs-face-s, 36%) var(--rs-face-l, 32%)) : variables résolues par `vars`.
    const parts = [...hsl[1].matchAll(/var\((--[\w-]+)(?:,\s*([^)]+))?\)|([\d.]+(?:deg|%)?)/g)].map((m) =>
      m[1] ? (vars.get(m[1]) ?? m[2]) : m[3]
    )
    const [h, s, l] = parts.map((part) => parseFloat(String(part)))
    return hslToRgb(h, s / 100, l / 100)
  }
  throw new Error(`couleur non gérée par le test : ${v}`)
}

function over(top: Rgba, under: Rgba): Rgba {
  const a = top[3]
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) as Rgba
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number): number => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const DARK = themeVars(":root[data-theme='dark']")
const LIGHT = themeVars(":root[data-theme='light']")
/** Variables des teintes d'avatars propres à results.css, par thème. */
function faceVars(theme: Vars, light: boolean, hue: number): Vars {
  const vars = new Map(theme)
  const scope = light ? ":root[data-theme='light'] .rs-modal" : '.rs-modal'
  for (const name of ['--rs-face-s', '--rs-face-l']) {
    const value = ruleValue(scope, name)
    if (value === undefined) throw new Error(`${name} absent de ${scope}`)
    vars.set(name, value)
  }
  const h = ruleValue(`.rs-hue-${hue}`, '--rs-h')
  if (h === undefined) throw new Error(`.rs-hue-${hue} sans --rs-h`)
  vars.set('--rs-h', h)
  return vars
}

const THEMES = [
  ['sombre', DARK, false],
  ['clair', LIGHT, true]
] as const

/**
 * Texte de la fenêtre et de la fiche : sélecteur → surfaces sur lesquelles il est posé
 * (tokens). Le fond propre de la règle (pastille, puce pressée, bouton) est composé
 * par-dessus chaque surface. « picked » = ligne cochée de la liste.
 */
const TEXT_ON: ReadonlyArray<[string, readonly string[]]> = [
  ['.rs-pill--confirmed', ['--panel-2', '--panel', '--node-bg', 'picked']],
  ['.rs-pill--toCheck', ['--panel-2', '--panel', '--node-bg', 'picked']],
  ['.rs-pill--board', ['--panel-2', '--panel']],
  ['.rs-modal .cm-modal__kicker', ['--panel']],
  ['.rs-title-rest', ['--panel']],
  ['.rs-modal .cm-modal__subtitle', ['--panel']],
  ['.rs-synth__title', ['--bg-elev']],
  ['.rs-synth__count', ['--bg-elev']],
  ['.rs-synth__more', ['--bg-elev']],
  ['.rs-name-chip', ['--bg-elev']],
  ['.rs-search input::placeholder', ['--panel-2']],
  ['.rs-chip', ['--panel']],
  ['.rs-chip:hover', ['--panel']],
  ['.rs-chip__count', ['--panel', '--panel-2']],
  [".rs-chip[aria-pressed='true']", ['--panel']],
  ['.rs-check', ['--panel']],
  ['.rs-sort', ['--panel']],
  ['.rs-sort select', ['--panel']],
  ['.rs-seg__btn', ['--panel']],
  [".rs-seg__btn[aria-pressed='true']", ['--panel']],
  ['.rs-empty', ['--panel']],
  ['.rs-open', ['--panel-2']],
  ['.rs-icon-btn', ['--panel-2', '--panel']],
  ['.rs-card__cat', ['--panel-2']],
  ['.rs-card__handle', ['--panel-2']],
  ['.rs-card__nopreview', ['--panel-2']],
  ['.rs-card__bio', ['--panel-2']],
  ['.rs-card__details', ['--panel-2']],
  ['.rs-card__url', ['--panel-2']],
  ['.rs-th', ['--panel']],
  ['.rs-td--dim', ['--panel', '--panel-2', 'picked']],
  ['.rs-site__note', ['--panel', '--panel-2', 'picked']],
  ['.rs-profile__sub', ['--panel', '--panel-2', 'picked']],
  ['.rs-profile__handle', ['--panel', '--panel-2', 'picked']],
  ['.rs-link', ['--panel', '--panel-2', 'picked']],
  ['.rs-foot', ['--bg-elev']],
  ['.rs-notice', ['--bg-elev']],
  ['.rs-btn', ['--bg-elev']],
  ['.rs-btn--primary', ['--bg-elev']],
  ['.nd-results__faces-count', ['--node-bg']],
  ['.nd-results__onboard', ['--node-bg']],
  ['.nd-results__warn', ['--node-bg']],
  ['.nd-results__bar-label', ['--node-bg']],
  ['.nd-results__bar-count', ['--node-bg']],
  ['.nd-results__preview .nd-results__more', ['--node-bg']],
  ['.nd-results__open', ['--node-bg']],
  ['.bd-results', ['--panel']],
  ['.bd-results__notice', ['--panel']]
]

/** Surface sous le texte : un token, ou la ligne cochée (fond translucide sur --panel). */
function surface(name: string, vars: Vars): Rgba {
  const panel = color('var(--panel)', vars)
  if (name !== 'picked') return color(`var(${name})`, vars)
  const picked = ruleValue('.rs-row--picked .rs-td', 'background')
  if (!picked) throw new Error('fond de la ligne cochée absent')
  return over(color(picked, vars), panel)
}

describe('fenêtre et fiche de résultats — texte ≥ 4,5:1 dans les deux thèmes', () => {
  for (const [label, vars] of THEMES) {
    it(`thème ${label} : chaque texte coloré sur chacune de ses surfaces`, () => {
      const failures: string[] = []
      for (const [selector, surfaces] of TEXT_ON) {
        const fg = ruleValue(selector, 'color')
        if (fg === undefined) throw new Error(`${selector} : aucune couleur de texte déclarée`)
        const bg = ruleValue(selector, 'background')
        for (const name of surfaces) {
          const under = surface(name, vars)
          const back = bg === undefined ? under : over(color(bg, vars), under)
          const ratio = contrast(over(color(fg, vars), back), back)
          if (ratio < 4.5) failures.push(`${selector} sur ${name} : ${ratio.toFixed(2)}:1`)
        }
      }
      expect(failures).toEqual([])
    })

    it(`thème ${label} : compteur d’une puce PRESSÉE (fond accent) ≥ 4,5:1`, () => {
      const chipBg = ruleValue(".rs-chip[aria-pressed='true']", 'background')
      const countFg = ruleValue(".rs-chip[aria-pressed='true'] .rs-chip__count", 'color')
      expect(chipBg).toBeDefined()
      expect(countFg).toBeDefined()
      const back = over(color(chipBg!, vars), color('var(--panel)', vars))
      expect(contrast(color(countFg!, vars), back)).toBeGreaterThanOrEqual(4.5)
      // Pas d'opacité sur les compteurs : elle ferait passer le texte sous le seuil.
      expect(ruleValue('.rs-chip__count', 'opacity')).toBeUndefined()
    })
  }

  for (const [label, vars, light] of THEMES) {
    it(`thème ${label} : initiales et lettres de site sur les 8 teintes`, () => {
      const fg = ruleValue('.rs-tile', 'color')
      const bg = ruleValue('.rs-tile', 'background')
      expect(fg).toBeDefined()
      expect(bg).toBeDefined()
      for (let hue = 0; hue < 8; hue++) {
        const local = faceVars(vars, light, hue)
        const ratio = contrast(color(fg!, local), color(bg!, local))
        expect(ratio, `teinte ${hue}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  it('pastilles d’état : texte « -strong » sur fond « -soft » (jamais --success / --warn seuls)', () => {
    expect(ruleValue('.rs-pill--confirmed', 'color')).toBe('var(--success-strong)')
    expect(ruleValue('.rs-pill--confirmed', 'background')).toBe('var(--success-soft)')
    expect(ruleValue('.rs-pill--toCheck', 'color')).toBe('var(--warn-strong)')
    expect(ruleValue('.rs-pill--toCheck', 'background')).toBe('var(--warn-soft)')
  })
})
