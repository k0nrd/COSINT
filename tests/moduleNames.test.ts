/**
 * v2.0 (T-0016, L7, plan §6.4) — noms des modules dans les trois langues
 * (src/shared/moduleNames.ts).
 *
 * La table couvre EXACTEMENT les slugs du catalogue livré (cosint/market/index.json, modules du
 * Market et modules livrés réunis). Pour un module du Market, ses noms égalent ceux de l'index :
 * renommer un module dans market.json sans recopier l'ancien nom dans `previousNames` fait
 * échouer ce fichier. Le `name:` de chaque manifeste fait partie des variantes reconnues
 * (lignes de synthèse écrites avant L7). Aucun réseau : lecture de fichiers seulement.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseMarketIndex, type MarketIndex } from '../src/shared/moduleMarket'
import {
  MODULE_NAMES,
  isPersonalModule,
  moduleDisplayName,
  moduleNameKey,
  moduleNameVariants,
  moduleNamesOf,
  type ModuleNameLang
} from '../src/shared/moduleNames'
import { RESULT_TOOL_MAX } from '@/lib/resultListModel'

const ROOT = join(__dirname, '..')
const LANGS: readonly ModuleNameLang[] = ['fr', 'en', 'pl']

function loadIndex(): MarketIndex {
  const index = parseMarketIndex(readFileSync(join(ROOT, 'cosint', 'market', 'index.json'), 'utf8'))
  if (!index) throw new Error('cosint/market/index.json illisible')
  return index
}

const INDEX = loadIndex()
const INDEX_SLUGS = [...INDEX.modules.map((m) => m.slug), ...INDEX.included.map((m) => m.slug)]

/** `name:` d'un manifest.yaml (ligne de premier niveau, entre guillemets doubles ou non). */
function manifestName(path: string): string {
  const text = readFileSync(path, 'utf8')
  const match = /^name:\s*(?:"((?:[^"\\]|\\.)*)"|(.+?))\s*$/m.exec(text)
  if (!match) throw new Error(`name: absent de ${path}`)
  return match[1] !== undefined ? match[1].replace(/\\"/g, '"') : match[2]
}

function manifests(): { slug: string; name: string }[] {
  const out: { slug: string; name: string }[] = []
  for (const dir of [join(ROOT, 'cosint', 'modules'), join(ROOT, 'cosint', 'market')]) {
    for (const slug of readdirSync(dir)) {
      const path = join(dir, slug, 'manifest.yaml')
      if (existsSync(path)) out.push({ slug, name: manifestName(path) })
    }
  }
  return out
}

describe('MODULE_NAMES — table et catalogue', () => {
  it('couvre exactement les slugs de index.json (Market et livrés réunis)', () => {
    expect(Object.keys(MODULE_NAMES).sort()).toEqual([...INDEX_SLUGS].sort())
    expect(INDEX_SLUGS.length).toBeGreaterThanOrEqual(28)
  })

  it('fr, en et pl non vides, sans caractère de contrôle, au plus RESULT_TOOL_MAX caractères', () => {
    for (const [slug, names] of Object.entries(MODULE_NAMES)) {
      for (const lang of LANGS) {
        const name = names[lang]
        expect(typeof name, `${slug} ${lang}`).toBe('string')
        expect(name.trim(), `${slug} ${lang}`).not.toBe('')
        expect(name, `${slug} ${lang}`).toBe(name.trim())
        expect(/[\u0000-\u001f\u007f]/.test(name), `${slug} ${lang}`).toBe(false)
        // Plus long, `tool` d'une fiche de résultats serait coupé et ne serait plus reconnu.
        expect(name.length, `${slug} ${lang}`).toBeLessThanOrEqual(RESULT_TOOL_MAX)
      }
      for (const previous of names.previousNames ?? []) {
        expect(previous.trim(), slug).not.toBe('')
        expect(previous.length, slug).toBeLessThanOrEqual(RESULT_TOOL_MAX)
      }
    }
  })

  it('modules du Market : fr, en et pl égaux aux noms de l’index (pl absent → en)', () => {
    expect(INDEX.modules.length).toBeGreaterThanOrEqual(13)
    for (const entry of INDEX.modules) {
      const names = moduleNamesOf(entry.slug)
      expect(names, entry.slug).not.toBeNull()
      expect(names?.fr, entry.slug).toBe(entry.name.fr)
      expect(names?.en, entry.slug).toBe(entry.name.en)
      expect(names?.pl, entry.slug).toBe(entry.name.pl && entry.name.pl !== '' ? entry.name.pl : entry.name.en)
    }
  })

  it('le name: de chaque manifeste fait partie des variantes de son slug', () => {
    const all = manifests()
    expect(all.length).toBe(INDEX_SLUGS.length)
    for (const { slug, name } of all) {
      const keys = moduleNameVariants(slug).map(moduleNameKey)
      expect(keys, `${slug} : « ${name} »`).toContain(moduleNameKey(name))
    }
  })

  it('modules livrés : le nom de l’index (manifeste) fait partie des variantes', () => {
    for (const entry of INDEX.included) {
      expect(moduleNameVariants(entry.slug).map(moduleNameKey), entry.slug).toContain(moduleNameKey(entry.name))
    }
  })

  it('aucune variante n’est commune à deux slugs', () => {
    const owner = new Map<string, string>()
    for (const slug of Object.keys(MODULE_NAMES)) {
      for (const variant of moduleNameVariants(slug)) {
        const key = moduleNameKey(variant)
        const first = owner.get(key)
        expect(first === undefined || first === slug, `« ${variant} » : ${first} et ${slug}`).toBe(true)
        owner.set(key, slug)
      }
    }
  })

  it('table figée et sans prototype', () => {
    expect(Object.isFrozen(MODULE_NAMES)).toBe(true)
    expect(Object.getPrototypeOf(MODULE_NAMES)).toBeNull()
    for (const names of Object.values(MODULE_NAMES)) {
      expect(Object.isFrozen(names)).toBe(true)
      if (names.previousNames) expect(Object.isFrozen(names.previousNames)).toBe(true)
    }
  })

  it('aucune apostrophe droite dans les noms courants (seulement dans previousNames)', () => {
    for (const [slug, names] of Object.entries(MODULE_NAMES)) {
      for (const lang of LANGS) expect(names[lang].includes("'"), `${slug} ${lang}`).toBe(false)
    }
  })
})

describe('moduleDisplayName', () => {
  it('donne le nom de la langue demandée', () => {
    expect(moduleDisplayName('github_profile', 'fr', 'GitHub Public User Profile')).toBe(
      'GitHub — profil public et comptes liés'
    )
    expect(moduleDisplayName('github_profile', 'en', 'GitHub Public User Profile')).toBe(
      'GitHub — public profile and linked accounts'
    )
    expect(moduleDisplayName('github_profile', 'pl', 'GitHub Public User Profile')).toBe(
      'GitHub — profil publiczny i powiązane konta'
    )
    expect(moduleDisplayName('rdap_ip', 'en')).toBe('RDAP — IP address holder')
    expect(moduleDisplayName('username_sites', 'fr')).toBe('Recherche de pseudo multi-sites')
  })

  it('slug inconnu : nom du manifeste, sinon le slug', () => {
    expect(moduleDisplayName('my_module', 'en', 'My module')).toBe('My module')
    expect(moduleDisplayName('my_module', 'en')).toBe('my_module')
    expect(moduleDisplayName('my_module', 'en', '')).toBe('my_module')
    expect(moduleDisplayName('my_module', 'en', '   ')).toBe('my_module')
    expect(moduleDisplayName('my_module', 'en', null)).toBe('my_module')
  })

  it('module personnel : jamais la table, même avec un slug du catalogue', () => {
    expect(moduleDisplayName('github_profile', 'fr', 'Mon module GitHub', true)).toBe('Mon module GitHub')
    expect(moduleDisplayName('github_profile', 'fr', '', true)).toBe('github_profile')
    expect(moduleDisplayName('github_profile', 'fr', 'Mon module GitHub', false)).toBe(
      'GitHub — profil public et comptes liés'
    )
  })

  it('clés héritées de Object.prototype : repli', () => {
    for (const slug of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(moduleNamesOf(slug), slug).toBeNull()
      expect(moduleDisplayName(slug, 'fr', 'Nom'), slug).toBe('Nom')
      expect(moduleDisplayName(slug, 'fr'), slug).toBe(slug)
      expect(moduleNameVariants(slug), slug).toEqual([slug])
    }
    expect(moduleNamesOf(42)).toBeNull()
    expect(moduleNamesOf(null)).toBeNull()
  })
})

describe('moduleNameKey et moduleNameVariants', () => {
  it('apostrophes typographiques, blancs et forme Unicode ne comptent pas', () => {
    const rsquo = String.fromCharCode(0x2019)
    const lsquo = String.fromCharCode(0x2018)
    const modifier = String.fromCharCode(0x2bc)
    expect(moduleNameKey(`d${rsquo}une`)).toBe("d'une")
    expect(moduleNameKey(`d${lsquo}une`)).toBe("d'une")
    expect(moduleNameKey(`d${modifier}une`)).toBe("d'une")
    expect(moduleNameKey('  RDAP  —\ttitulaire \n ')).toBe('RDAP — titulaire')
    const decomposed = 'Synth' + String.fromCharCode(0x65, 0x300) + 'se'
    expect(moduleNameKey(decomposed)).toBe(moduleNameKey('Synthèse'))
  })

  it('fr, en, pl, previousNames, slug puis les extra, sans doublon', () => {
    expect(moduleNameVariants('domain_footprint')).toEqual([
      'Empreinte d’un domaine — sous-domaines, Microsoft 365, fichiers archivés',
      'Domain footprint — subdomains, Microsoft 365, archived files',
      'Ślad domeny — subdomeny, Microsoft 365, zarchiwizowane pliki',
      'Domain footprint (subdomains, Microsoft 365, archived files)',
      'domain_footprint'
    ])
    // rdap_ip : l'ancien nom du manifeste (apostrophe droite) a la même clé que le fr.
    expect(moduleNameVariants('rdap_ip')).toEqual([
      'RDAP — titulaire d’une adresse IP',
      'RDAP — IP address holder',
      'RDAP — właściciel adresu IP',
      'rdap_ip'
    ])
    expect(moduleNameVariants('github_profile', 'Libellé courant', null, undefined, '', '  ', 'GitHub Public User Profile')).toEqual([
      'GitHub — profil public et comptes liés',
      'GitHub — public profile and linked accounts',
      'GitHub — profil publiczny i powiązane konta',
      'GitHub Public User Profile',
      'github_profile',
      'Libellé courant'
    ])
  })

  it('slug inconnu : le slug puis les extra', () => {
    expect(moduleNameVariants('my_module', ' Mon module ', 'Mon module')).toEqual(['my_module', 'Mon module'])
  })

  it('chaque nom de la table fait partie des variantes, previousNames compris', () => {
    for (const [slug, names] of Object.entries(MODULE_NAMES)) {
      const keys = moduleNameVariants(slug).map(moduleNameKey)
      for (const text of [names.fr, names.en, names.pl, ...(names.previousNames ?? []), slug]) {
        expect(keys, slug).toContain(moduleNameKey(text))
      }
    }
  })
})

describe('isPersonalModule', () => {
  it('source d’abord, sinon origine', () => {
    expect(isPersonalModule({ source: 'personal', origin: 'user' })).toBe(true)
    expect(isPersonalModule({ source: 'market', origin: 'user' })).toBe(false)
    expect(isPersonalModule({ source: 'bundled', origin: 'bundled' })).toBe(false)
    expect(isPersonalModule({ origin: 'user' })).toBe(true)
    expect(isPersonalModule({ origin: 'bundled' })).toBe(false)
    expect(isPersonalModule({ source: null, origin: 'user' })).toBe(true)
    expect(isPersonalModule({})).toBe(false)
  })
})
