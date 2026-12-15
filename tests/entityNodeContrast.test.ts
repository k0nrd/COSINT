/**
 * v2.0 (D7 + D8, second review) — contraste du texte ajouté sur les fiches du tableau,
 * calculé depuis les VRAIS fichiers de style (styles/tokens.css, nodes/entity.css), dans
 * les deux thèmes : pastilles « Confirmé » / « À vérifier » et texte d'attente de la
 * bannière (« réception… »). Petit texte (10,5 px) : WCAG AA demande 4,5:1.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const TOKENS = readFileSync(resolve(__dirname, '../src/renderer/src/styles/tokens.css'), 'utf8')
const ENTITY_CSS = readFileSync(resolve(__dirname, '../src/renderer/src/components/nodes/entity.css'), 'utf8')

type Rgba = [number, number, number, number]

/** Variables d'un bloc de thème (le premier bloc dont le sélecteur contient `selector`). */
function themeVars(selector: string): Map<string, string> {
  const blocks = [...TOKENS.matchAll(/([^{}]+)\{([^}]*)\}/g)]
  const block = blocks.find((match) => match[1].includes(selector))
  if (!block) throw new Error(`bloc introuvable : ${selector}`)
  const vars = new Map<string, string>()
  for (const decl of block[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars.set(decl[1], decl[2].trim())
  return vars
}

function parseColor(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgba
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value)
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])]
  throw new Error(`couleur non gérée par le test : ${value}`)
}

/** Couleur (éventuellement translucide) posée sur un fond opaque. */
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

/** Déclaration `property` de la règle `selector` d'entity.css (première occurrence exacte). */
function ruleValue(selector: string, property: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rule = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(ENTITY_CSS)
  if (!rule) throw new Error(`règle introuvable : ${selector}`)
  const decl = new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+);`).exec(rule[1])
  if (!decl) throw new Error(`${property} absent de ${selector}`)
  return decl[1].trim()
}

/** Nom de variable d'une valeur `var(--x)` (sans repli). */
function varName(value: string): string {
  const match = /^var\((--[\w-]+)\)$/.exec(value)
  if (!match) throw new Error(`valeur attendue sous la forme var(--x) : ${value}`)
  return match[1]
}

const THEMES = [
  ['sombre', themeVars(":root[data-theme='dark']")],
  ['clair', themeVars(":root[data-theme='light']")]
] as const

describe('pastilles d’état sur une fiche (D7) — texte ≥ 4,5:1 dans les deux thèmes', () => {
  for (const badge of ['confirmed', 'toCheck'] as const) {
    it(`pastille ${badge} : couleurs par tokens, sans color-mix`, () => {
      const color = ruleValue(`.nd-entity-pill--${badge}`, 'color')
      const background = ruleValue(`.nd-entity-pill--${badge}`, 'background')
      expect(background).not.toContain('color-mix')
      for (const [name, vars] of THEMES) {
        const node = parseColor(vars.get('--node-bg')!)
        const text = parseColor(vars.get(varName(color))!)
        const fill = over(parseColor(vars.get(varName(background))!), node)
        const ratio = contrast(text, fill)
        expect(ratio, `${badge}, thème ${name} : ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  it('« À vérifier » utilise --warn-soft, défini dans les deux thèmes', () => {
    expect(ruleValue('.nd-entity-pill--toCheck', 'background')).toBe('var(--warn-soft)')
    for (const [, vars] of THEMES) expect(vars.has('--warn-soft')).toBe(true)
  })
})

describe('images focalisables (D8) — anneau de focus visible', () => {
  it('bannière et couverture : contour (dessiné par-dessus l’image), pas d’ombre « inset » cachée dessous', () => {
    const rule = /\.nd-entity-banner:focus-visible,\s*\.nd-entity-image:focus-visible\s*\{([^}]*)\}/.exec(ENTITY_CSS)
    expect(rule).not.toBeNull()
    expect(rule![1]).toMatch(/outline:\s*2px solid var\(--border-focus\)/)
    expect(rule![1]).not.toContain('inset')
  })
})

describe('image en erreur (P6) — texte « Transfert de l’image incomplet… » ≥ 4,5:1 dans les deux thèmes', () => {
  it('--danger-strong sur le fond de la bannière et de la couverture ; thème sombre inchangé', () => {
    const color = varName(ruleValue('.nd-entity-image__ph--failed', 'color'))
    for (const holder of ['.nd-entity-banner', '.nd-entity-image']) {
      const background = varName(ruleValue(holder, 'background'))
      for (const [name, vars] of THEMES) {
        const ratio = contrast(parseColor(vars.get(color)!), parseColor(vars.get(background)!))
        expect(ratio, `${holder}, thème ${name} : ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
      }
    }
    const dark = THEMES[0][1]
    expect(dark.get(color)).toBe(dark.get('--danger'))
  })
})

describe('bannière en attente (D8) — texte « réception… » ≥ 4,5:1 dans les deux thèmes', () => {
  it('--text-mute sur le fond de la bannière', () => {
    const background = varName(ruleValue('.nd-entity-banner', 'background'))
    expect(ruleValue('.nd-entity-image__ph', 'color')).toBe('var(--text-mute)')
    for (const [name, vars] of THEMES) {
      const ratio = contrast(parseColor(vars.get('--text-mute')!), parseColor(vars.get(background)!))
      expect(ratio, `thème ${name} : ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('texte secondaire (--text-mute) sur les surfaces — ≥ 4,5:1 dans les deux thèmes (T-0013)', () => {
  it('--text-mute sur chaque fond de surface, clair comme sombre', () => {
    const surfaces = ['--bg', '--bg-elev', '--panel', '--panel-2', '--panel-3', '--node-bg', '--canvas-bg']
    for (const [name, vars] of THEMES) {
      const text = parseColor(vars.get('--text-mute')!)
      for (const surface of surfaces) {
        const ratio = contrast(text, parseColor(vars.get(surface)!))
        expect(ratio, `${surface}, thème ${name} : ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('la hiérarchie reste --text > --text-dim > --text-mute (contraste sur --panel)', () => {
    for (const [name, vars] of THEMES) {
      const onPanel = (token: string): number => contrast(parseColor(vars.get(token)!), parseColor(vars.get('--panel')!))
      expect(onPanel('--text'), `thème ${name}`).toBeGreaterThan(onPanel('--text-dim'))
      expect(onPanel('--text-dim'), `thème ${name}`).toBeGreaterThan(onPanel('--text-mute'))
    }
  })
})
