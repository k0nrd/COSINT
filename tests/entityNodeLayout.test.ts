/**
 * v2.0 (D8) — mise en page d'une fiche entité sur le tableau (lib/entityNodeLayout.ts) :
 * ligne « @pseudo » et présentation d'un compte, champs de la grille, hauteur ajoutée par
 * les images et l'estimation de hauteur utilisée pour poser les fiches d'une recherche
 * sans chevauchement (`estimateEntityCardHeight`).
 */
import { describe, expect, it } from 'vitest'
import type { BoardNodeData, EntityField, EntityImage } from '@/types'
import {
  bioLineCount,
  displayLinkText,
  ENTITY_NODE_EXTRA,
  entityNodeExtraHeight,
  entityNodeParts,
  titleShowsHandle
} from '@/lib/entityNodeLayout'
import { estimateEntityCardHeight } from '@/lib/moduleResults'
import { makeEntityNode } from '@/sync/boardOps'
import { setLocale } from '@/i18n'

function field(label: string, value: string, kind: EntityField['kind'] = 'text', shown?: boolean): EntityField {
  return {
    id: `f-${label}-${value.length}`,
    label,
    kind,
    value,
    updatedBy: 'alice',
    updatedAt: 0,
    ...(shown === undefined ? {} : { shown })
  }
}

function card(
  fields: EntityField[],
  images: EntityImage[] = [],
  entityType = 'account_profile',
  title = 'Alex Martin'
): BoardNodeData {
  const node = makeEntityNode({ entityType, x: 0, y: 0, title }, 'alice')
  return { ...node, fields, ...(images.length > 0 ? { images } : {}) }
}

const H = (n: number): string => `H${String(n).padStart(3, '0')}xxxxxxxxxxxxxxxxxx`.slice(0, 22)
const BIO = 'Surtout des photos de ciel et de nuages, et parfois de montagnes au loin.' // 74 car. → 3 lignes

describe('entityNodeParts — compte : « @pseudo », présentation, grille', () => {
  it('le pseudo et la présentation quittent la grille ; Plateforme, Lien et État y restent', () => {
    const fields = [
      field('Plateforme', 'GitHub'),
      field('Pseudo', 'god'),
      field('Lien', 'https://github.com/god', 'url'),
      field('Bio', BIO, 'longtext'),
      field('État', 'Confirmé')
    ]
    const parts = entityNodeParts(card(fields))
    expect(parts.handle).toBe('god')
    expect(parts.bio).toBe(BIO)
    expect(parts.fields.map((f) => f.label)).toEqual(['Plateforme', 'Lien', 'État'])
  })

  it('libellés reconnus dans toutes les langues, et l’ancien « Identifiant / @ » (« @ » retiré)', () => {
    expect(entityNodeParts(card([field('Username', 'god')])).handle).toBe('god')
    expect(entityNodeParts(card([field('Pseudonim', 'god')])).handle).toBe('god')
    expect(entityNodeParts(card([field('Identifiant / @', '@god')])).handle).toBe('god')
    expect(entityNodeParts(card([field('Bio', '  deux\n lignes  ', 'longtext')])).bio).toBe('deux lignes')
  })

  it('pas de ligne « @pseudo » quand le titre le contient déjà (« Reddit — @god »), champ retiré quand même', () => {
    const parts = entityNodeParts(card([field('Pseudo', 'God'), field('Lien', 'https://reddit.com/user/god', 'url')], [], 'account_profile', 'Reddit — @god'))
    expect(parts.handle).toBeNull()
    expect(parts.fields.map((f) => f.label)).toEqual(['Lien'])
    // Titre égal au pseudo (avec ou sans « @ ») : pas de redite non plus.
    expect(entityNodeParts(card([field('Pseudo', 'god')], [], 'account_profile', 'God')).handle).toBeNull()
    expect(entityNodeParts(card([field('Pseudo', 'god')], [], 'account_profile', '@god')).handle).toBeNull()
    // Un titre qui contient le pseudo SANS « @ » garde la ligne (« Godzilla » ≠ « @god »).
    expect(entityNodeParts(card([field('Pseudo', 'god')], [], 'account_profile', 'Godzilla')).handle).toBe('god')
  })

  it('second review — « @pseudo » doit être un mot entier du titre : « @john_smith » ne cache pas « john »', () => {
    // Le champ quitte toujours la grille : une fausse détection effaçait le pseudo de la fiche.
    const parts = entityNodeParts(card([field('Pseudo', 'john')], [], 'account_profile', 'Twitter — @john_smith'))
    expect(parts.handle).toBe('john')
    expect(parts.fields).toEqual([])
    expect(titleShowsHandle('Twitter — @johnny', 'john')).toBe(false)
    expect(titleShowsHandle('Contact : john@god.example', 'god')).toBe(false)
    expect(titleShowsHandle('@god.fr', 'god')).toBe(false)
    // Mot entier : en fin de titre, avant une espace, une parenthèse ou un tiret long.
    expect(titleShowsHandle('Reddit — @God', 'god')).toBe(true)
    expect(titleShowsHandle('@god (Reddit)', 'god')).toBe(true)
    expect(titleShowsHandle('x @godzilla puis @god', 'god')).toBe(true)
    expect(titleShowsHandle('@god', 'god')).toBe(true)
    expect(titleShowsHandle('GOD', 'god')).toBe(true)
    expect(titleShowsHandle('Reddit', '')).toBe(false)
  })

  it('l’œil du panneau Détails est respecté : un champ masqué ne s’affiche nulle part', () => {
    const parts = entityNodeParts(
      card([field('Pseudo', 'god', 'text', false), field('Bio', BIO, 'longtext', false), field('Plateforme', 'X', 'text', true)])
    )
    expect(parts).toMatchObject({ handle: null, bio: null })
    expect(parts.fields.map((f) => f.label)).toEqual(['Plateforme'])
  })

  it('les autres types ne sont pas touchés (un champ « Bio » d’une personne reste dans la grille)', () => {
    const fields = [field('Pseudo', 'god'), field('Bio', BIO, 'longtext')]
    const parts = entityNodeParts(card(fields, [], 'person'))
    expect(parts).toMatchObject({ handle: null, bio: null })
    expect(parts.fields).toHaveLength(2)
  })

  it('valeurs vides ignorées', () => {
    const parts = entityNodeParts(card([field('Pseudo', ' @ '), field('Bio', '   ', 'longtext')]))
    expect(parts).toMatchObject({ handle: null, bio: null })
  })
})

describe('entityNodeExtraHeight — une règle par élément', () => {
  const avatar: EntityImage = { hash: H(1), display: 'avatar' }
  const banner: EntityImage = { hash: H(2), display: 'banner' }
  const inline: EntityImage = { hash: H(3) }

  it('photo de profil seule +14 ; bannière +72 ; bannière + photo +72 +26 ; couverture +168', () => {
    expect(entityNodeExtraHeight(card([]))).toBe(0)
    expect(entityNodeExtraHeight(card([], [avatar]))).toBe(14)
    expect(entityNodeExtraHeight(card([], [banner]))).toBe(72)
    expect(entityNodeExtraHeight(card([], [banner, avatar]))).toBe(72 + 26)
    expect(entityNodeExtraHeight(card([], [inline]))).toBe(168)
    expect(entityNodeExtraHeight(card([], [avatar, banner, inline]))).toBe(72 + 26 + 168)
  })

  it('couverture comptée SEULEMENT s’il y a une image dans la fiche', () => {
    expect(entityNodeExtraHeight(card([], [avatar, { hash: H(4), display: 'avatar' }]))).toBe(14)
  })

  it('ligne « @pseudo » +15 ; présentation min(3, ⌈n/34⌉) × 17 + 6', () => {
    expect(entityNodeExtraHeight(card([field('Pseudo', 'god')]))).toBe(15)
    expect(entityNodeExtraHeight(card([field('Bio', 'x'.repeat(34), 'longtext')]))).toBe(17 + 6)
    expect(entityNodeExtraHeight(card([field('Bio', 'x'.repeat(35), 'longtext')]))).toBe(2 * 17 + 6)
    expect(entityNodeExtraHeight(card([field('Bio', 'x'.repeat(300), 'longtext')]))).toBe(3 * 17 + 6)
    expect(bioLineCount('')).toBe(0)
    expect(bioLineCount('é'.repeat(68))).toBe(2)
    expect(ENTITY_NODE_EXTRA.bioMaxLines).toBe(3)
  })

  it('pas de ligne « @pseudo » comptée quand le titre la contient déjà', () => {
    expect(entityNodeExtraHeight(card([field('Pseudo', 'god')], [], 'account_profile', 'Reddit — @god'))).toBe(0)
  })
})

describe('estimateEntityCardHeight — fiche de compte (D6 + D8)', () => {
  const base = [
    field('Plateforme', 'Mastodon'),
    field('Pseudo', 'god'),
    field('Lien', 'https://mastodon.social/@god', 'url'),
    field('État', 'Confirmé')
  ]

  it('avec photo de profil et présentation ≥ la même fiche sans elles + 14 + 23', () => {
    const plain = estimateEntityCardHeight(card(base))
    const rich = estimateEntityCardHeight(
      card([...base, field('Bio', 'Surtout des photos de ciel.', 'longtext')], [{ hash: H(1), display: 'avatar' }])
    )
    expect(rich).toBeGreaterThanOrEqual(plain + 14 + 23)
  })

  it('le pseudo et la présentation ne sont plus comptés comme lignes de champ', () => {
    const withBio = card([...base, field('Bio', 'x'.repeat(300), 'longtext')])
    const withoutBio = card(base)
    // 300 caractères comptés en lignes de champ (20/ligne) feraient +15 lignes ; en paragraphe : 3 lignes.
    expect(estimateEntityCardHeight(withBio) - estimateEntityCardHeight(withoutBio)).toBe(3 * 17 + 6)
  })

  it('une photo de profil seule n’ajoute plus 168 px de couverture', () => {
    const avatarOnly = estimateEntityCardHeight(card(base, [{ hash: H(1), display: 'avatar' }]))
    const coverOnly = estimateEntityCardHeight(card(base, [{ hash: H(1) }]))
    expect(coverOnly - avatarOnly).toBe(168 - 14)
  })

  it('les autres fiches gardent l’estimation d’avant (couverture +168, champs en lignes)', () => {
    const person = card([field('Nom', 'Jeanne Martin'), field('Notes', 'x'.repeat(40), 'longtext')], [{ hash: H(1) }], 'person', 'Jeanne')
    // 56 (en-tête) + 8 (marge) + 168 (couverture) + 1 × 19 + 2 × 16 + 3
    expect(estimateEntityCardHeight({ ...person, height: 0 })).toBe(56 + 8 + 168 + 19 + 35)
  })
})

describe('displayLinkText — adresse d’un compte dans la grille', () => {
  it('sans schéma, sans « www. », sans barre finale', () => {
    expect(displayLinkText('https://www.reddit.com/user/god/')).toBe('reddit.com/user/god')
    expect(displayLinkText('http://mastodon.social/@god')).toBe('mastodon.social/@god')
    expect(displayLinkText('https://')).toBe('https://')
  })
})

describe('langue de l’interface sans effet sur la reconnaissance', () => {
  it('fiche française lue en interface anglaise', () => {
    setLocale('en')
    try {
      expect(entityNodeParts(card([field('Pseudo', 'god'), field('Bio', 'Salut', 'longtext')]))).toMatchObject({
        handle: 'god',
        bio: 'Salut'
      })
    } finally {
      setLocale('fr')
    }
  })
})
