/**
 * v2.0 — état d'un résultat (lib/resultState) et contrats i18n du lot « résultats soignés » :
 *  - verdict → badge « Confirmé » / « À vérifier » (jamais de pourcentage) ;
 *  - champ « État » d'une fiche, et ANCIEN champ « Vérification » reconnu en fr/en/pl ;
 *  - libellés des catégories de sites ;
 *  - pluriels `tn` selon les règles CLDR (fr, en, pl) ;
 *  - clés nouvelles présentes dans les trois langues, bascule « Cartes / Liste »,
 *    réglage du téléchargement des photos.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { setLocale, t, tn, type MessageKey, type PluralBase } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'
import {
  RESULT_CATEGORY_KEYS,
  categoryLabel,
  resultBadgeHint,
  resultBadgeLabel,
  resultBadgeOf,
  stateFieldBadge
} from '@/lib/resultState'
import type { EntityField, FieldKind } from '@/types'

afterEach(() => setLocale('fr'))

const DICTIONARIES: Record<string, Record<string, string>> = { fr, en, pl }

function field(label: string, value: string, kind: FieldKind = 'text'): Pick<EntityField, 'label' | 'kind' | 'value'> {
  return { label, kind, value }
}

describe('resultBadgeOf', () => {
  it('confirmé → confirmed ; douteux et non vérifié → toCheck', () => {
    expect(resultBadgeOf('confirmed')).toBe('confirmed')
    expect(resultBadgeOf('doubtful')).toBe('toCheck')
    expect(resultBadgeOf('unchecked')).toBe('toCheck')
  })
  it('absent ou inconnu → aucun badge', () => {
    for (const status of [undefined, null, '', 'Confirmed', 'ok', 0.7, {}, ['confirmed']]) {
      expect(resultBadgeOf(status)).toBeNull()
    }
  })
})

describe('resultBadgeLabel / resultBadgeHint', () => {
  it('textes dans la langue courante', () => {
    expect(resultBadgeLabel('confirmed')).toBe('Confirmé')
    expect(resultBadgeLabel('toCheck')).toBe('À vérifier')
    expect(resultBadgeHint('confirmed')).toBe('La deuxième vérification a confirmé ce compte.')
    expect(resultBadgeHint('toCheck')).toContain('ouvrez le lien')
    setLocale('en')
    expect(resultBadgeLabel('confirmed')).toBe('Confirmed')
    expect(resultBadgeLabel('toCheck')).toBe('To check')
    setLocale('pl')
    expect(resultBadgeLabel('toCheck')).toBe('Do sprawdzenia')
  })
  it('aucun pourcentage dans un badge ni une explication', () => {
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      for (const badge of ['confirmed', 'toCheck'] as const) {
        expect(resultBadgeLabel(badge)).not.toMatch(/%|\d/)
        expect(resultBadgeHint(badge)).not.toMatch(/%/)
      }
    }
  })
})

describe('stateFieldBadge', () => {
  it('nouveau champ « État » dans les trois langues', () => {
    expect(stateFieldBadge(field('État', 'Confirmé'))).toBe('confirmed')
    expect(stateFieldBadge(field('État', 'À vérifier'))).toBe('toCheck')
    expect(stateFieldBadge(field('Status', 'Confirmed'))).toBe('confirmed')
    expect(stateFieldBadge(field('Status', 'To check'))).toBe('toCheck')
    expect(stateFieldBadge(field('Stan', 'Potwierdzone'))).toBe('confirmed')
    expect(stateFieldBadge(field('Stan', 'Do sprawdzenia'))).toBe('toCheck')
  })

  it('ancien champ « Vérification » : Confirmé / Douteux / Non vérifié, en fr, en et pl', () => {
    expect(stateFieldBadge(field('Vérification', 'Confirmé'))).toBe('confirmed')
    expect(stateFieldBadge(field('Vérification', 'Douteux'))).toBe('toCheck')
    expect(stateFieldBadge(field('Vérification', 'Non vérifié'))).toBe('toCheck')
    expect(stateFieldBadge(field('Verification', 'Confirmed'))).toBe('confirmed')
    expect(stateFieldBadge(field('Verification', 'Doubtful'))).toBe('toCheck')
    expect(stateFieldBadge(field('Verification', 'Unchecked'))).toBe('toCheck')
    expect(stateFieldBadge(field('Weryfikacja', 'Potwierdzone'))).toBe('confirmed')
    expect(stateFieldBadge(field('Weryfikacja', 'Wątpliwe'))).toBe('toCheck')
    expect(stateFieldBadge(field('Weryfikacja', 'Niezweryfikowane'))).toBe('toCheck')
  })

  it('libellé et valeur peuvent venir de deux langues (pair dans une autre langue)', () => {
    expect(stateFieldBadge(field('Verification', 'Douteux'))).toBe('toCheck')
    expect(stateFieldBadge(field('État', 'Confirmed'))).toBe('confirmed')
    expect(stateFieldBadge(field('Stan', 'Non vérifié'))).toBe('toCheck')
  })

  it('reconnaît la fiche quelle que soit la langue de l’interface', () => {
    setLocale('pl')
    expect(stateFieldBadge(field('Vérification', 'Douteux'))).toBe('toCheck')
    setLocale('en')
    expect(stateFieldBadge(field('Weryfikacja', 'Potwierdzone'))).toBe('confirmed')
  })

  it('ignore les espaces de bord', () => {
    expect(stateFieldBadge(field(' État ', ' Confirmé '))).toBe('confirmed')
  })

  it('autre libellé, autre valeur, valeur vide ou champ non texte → null', () => {
    expect(stateFieldBadge(field('Notes', 'Confirmé'))).toBeNull()
    expect(stateFieldBadge(field('Confiance', 'Confirmé'))).toBeNull()
    expect(stateFieldBadge(field('État', 'Actif'))).toBeNull()
    expect(stateFieldBadge(field('État', ''))).toBeNull()
    expect(stateFieldBadge(field('État', '70 %'))).toBeNull()
    expect(stateFieldBadge(field('État', 'confirmé'))).toBeNull()
    expect(stateFieldBadge(field('État', 'Confirmé', 'longtext'))).toBeNull()
    expect(stateFieldBadge(field('Vérification', 'Confirmé', 'url'))).toBeNull()
  })
})

describe('catégories de sites', () => {
  it('les 15 clés WhatsMyName des sites interrogés', () => {
    expect([...RESULT_CATEGORY_KEYS].sort()).toEqual(
      [
        'art',
        'blog',
        'business',
        'coding',
        'finance',
        'gaming',
        'hobby',
        'images',
        'misc',
        'music',
        'news',
        'shopping',
        'social',
        'tech',
        'video'
      ].sort()
    )
  })

  it('chaque clé a un libellé dans chaque langue', () => {
    for (const key of [...RESULT_CATEGORY_KEYS, 'other']) {
      for (const [locale, dict] of Object.entries(DICTIONARIES)) {
        const label = dict[`modules.results.category.${key}`]
        expect(label, `${locale}: ${key}`).toBeTruthy()
      }
    }
  })

  it('clé connue → libellé traduit', () => {
    expect(categoryLabel('social')).toBe('Réseaux sociaux')
    expect(categoryLabel('coding')).toBe('Programmation')
    setLocale('en')
    expect(categoryLabel('social')).toBe('Social networks')
    setLocale('pl')
    expect(categoryLabel('gaming')).toBe('Gry')
  })

  it('vide, absente ou « other » → « Autre »', () => {
    expect(categoryLabel(undefined)).toBe('Autre')
    expect(categoryLabel('')).toBe('Autre')
    expect(categoryLabel('  ')).toBe('Autre')
    expect(categoryLabel('other')).toBe('Autre')
    setLocale('en')
    expect(categoryLabel(undefined)).toBe('Other')
  })

  it('clé inconnue non vide → la clé, première lettre en majuscule', () => {
    expect(categoryLabel('dating')).toBe('Dating')
    expect(categoryLabel('xx NSFW xx')).toBe('Xx NSFW xx')
  })
})

describe('tn — pluriels CLDR', () => {
  it('français : 0 et 1 au singulier, 2 au pluriel', () => {
    expect(tn('modules.results.photosCount', 0)).toBe('0 photo')
    expect(tn('modules.results.photosCount', 1)).toBe('1 photo')
    expect(tn('modules.results.photosCount', 2)).toBe('2 photos')
    expect(tn('modules.results.selectedCount', 2)).toBe('2 profils sélectionnés')
  })

  it('anglais : 1 au singulier, 2 au pluriel', () => {
    setLocale('en')
    expect(tn('modules.results.photosCount', 1)).toBe('1 photo')
    expect(tn('modules.results.photosCount', 2)).toBe('2 photos')
    expect(tn('modules.results.selectedRows', 1)).toBe('1 row selected')
  })

  it('polonais : one 1, few 2–4 et 22–24, many 5–21', () => {
    setLocale('pl')
    expect(tn('modules.results.photosCount', 1)).toBe('1 zdjęcie')
    expect(tn('modules.results.photosCount', 2)).toBe('2 zdjęcia')
    expect(tn('modules.results.photosCount', 5)).toBe('5 zdjęć')
    expect(tn('modules.results.photosCount', 12)).toBe('12 zdjęć')
    expect(tn('modules.results.photosCount', 22)).toBe('22 zdjęcia')
    expect(tn('modules.results.headline.account', 5, { target: 'god' })).toBe('god — 5 znalezionych profili')
  })

  it('paramètres en plus de {count}', () => {
    expect(tn('modules.results.headline.account', 3, { target: 'god' })).toBe('god — 3 profils trouvés')
    expect(tn('modules.results.headline.other', 1, { target: 'exemple.org' })).toBe('exemple.org — 1 résultat')
    setLocale('en')
    expect(tn('modules.results.headline.account', 1, { target: 'god' })).toBe('god — 1 profile found')
  })

  it('chaque racine plurielle existe en .one/.few/.many dans les trois langues', () => {
    const bases: PluralBase[] = [
      'modules.results.headline.account',
      'modules.results.headline.other',
      'modules.results.selectedCount',
      'modules.results.selectedRows',
      'modules.results.photosCount',
      'modules.results.confirmedCount',
      'modules.results.toCheckCount'
    ]
    for (const base of bases) {
      for (const suffix of ['one', 'few', 'many']) {
        for (const [locale, dict] of Object.entries(DICTIONARIES)) {
          expect(dict[`${base}.${suffix}`], `${locale}: ${base}.${suffix}`).toContain('{count}')
        }
      }
    }
  })
})

describe('clés i18n du lot « résultats soignés »', () => {
  const NEW_KEYS: MessageKey[] = [
    'modules.field.handle',
    'modules.field.link',
    'modules.field.bio',
    'modules.field.state',
    'modules.results.state.confirmed',
    'modules.results.state.toCheck',
    'modules.results.stateHint.confirmed',
    'modules.results.stateHint.toCheck',
    'modules.results.accountTitle',
    'modules.results.cardTitleTarget',
    'modules.results.synthesis',
    'modules.results.photosFound',
    'modules.results.namesFound',
    'modules.results.moreCount',
    'modules.results.filterOnName',
    'modules.results.toolbar',
    'modules.results.searchPlaceholder',
    'modules.results.stateFilter',
    'modules.results.stateFilter.all',
    'modules.results.stateFilter.confirmed',
    'modules.results.stateFilter.toCheck',
    'modules.results.categoryFilter',
    'modules.results.categoryFilter.all',
    'modules.results.sort.category',
    'modules.results.sort.site',
    'modules.results.sort.state',
    'modules.results.noPreview',
    'modules.results.noPreviewShort',
    'modules.results.openProfile',
    'modules.results.openLink',
    'modules.results.copyLink',
    'modules.results.linkCopied',
    'modules.results.copyFailed',
    'modules.results.pick',
    'modules.results.pickAria',
    'modules.results.alreadyOnBoard',
    'modules.results.col.site',
    'modules.results.col.profile',
    'modules.results.col.category',
    'modules.results.col.badge',
    'modules.results.col.pick',
    'modules.results.emptyFilters',
    'modules.results.selectedNone',
    'modules.results.selectedNoneRows',
    'modules.results.selectAllShown',
    'modules.results.unselectAllShown',
    'modules.results.promotePicked',
    'modules.results.openResults',
    'modules.results.onBoardCount',
    'entity.imageDisplay',
    'entity.imageDisplay.avatar',
    'entity.imageDisplay.banner',
    'entity.imageDisplay.inline',
    'entity.imageOpenMenu',
    'entity.imageMenu',
    'modules.opsec.photos',
    'settings.profilePhotos',
    // T-0033 : « settings.profilePhotosDesc2 » remplace « settings.profilePhotosDesc ».
    'settings.profilePhotosDesc2'
  ]

  it('présentes et non vides en fr, en et pl', () => {
    for (const key of NEW_KEYS) {
      for (const [locale, dict] of Object.entries(DICTIONARIES)) {
        expect(dict[key]?.trim(), `${locale}: ${key}`).toBeTruthy()
      }
    }
  })

  it('libellés français attendus par la maquette', () => {
    expect(t('modules.field.handle')).toBe('Pseudo')
    expect(t('modules.field.link')).toBe('Lien')
    expect(t('modules.field.state')).toBe('État')
    expect(t('modules.results.accountTitle', { site: 'Reddit', handle: 'god' })).toBe('Reddit — @god')
    expect(t('modules.results.noPreview')).toBe('Le site ne donne pas d’aperçu du profil.')
    expect(t('entity.imageDisplay.avatar')).toBe('Photo de profil')
  })

  it('la bascule d’affichage dit « Cartes / Liste », jamais « Tableau » (le tableau = la planche)', () => {
    expect([fr['modules.results.view.cards'], fr['modules.results.view.list']]).toEqual(['Cartes', 'Liste'])
    expect([en['modules.results.view.cards'], en['modules.results.view.list']]).toEqual(['Cards', 'List'])
    expect([pl['modules.results.view.cards'], pl['modules.results.view.list']]).toEqual(['Karty', 'Lista'])
    for (const dict of Object.values(DICTIONARIES)) {
      expect(Object.keys(dict)).not.toContain('modules.results.view.table')
    }
  })

  it('réglage des photos : libellé, aide (adresse donnée par la page de profil, adresse IP, « 100 % local »)', () => {
    expect(fr['settings.profilePhotos']).toBe('Télécharger les photos de profil trouvées')
    expect(fr['settings.profilePhotosDesc2']).toMatch(/adresse donnée par la page de profil/)
    expect(fr['settings.profilePhotosDesc2']).toMatch(/adresse IP/)
    expect(fr['settings.profilePhotosDesc2']).toMatch(/« 100 % local »/)
    expect(en['settings.profilePhotosDesc2']).toMatch(/address given by the profile page.*IP address.*100% local/)
    // T-0033 : en polonais, le mode se nomme « W pełni lokalny » (settings.modeLocal), pas « 100% lokalny ».
    expect(pl['settings.profilePhotosDesc2']).toMatch(/adresu podanego przez stronę profilu.*adresu IP.*W pełni lokalny/)
  })

  it('l’avertissement OPSEC parle des photos et nomme le réglage, dans chaque langue', () => {
    for (const dict of Object.values(DICTIONARIES)) {
      expect(dict['modules.opsec.photos']).toContain(dict['settings.profilePhotos'])
      expect(dict['modules.opsec.photos']).toMatch(/IP/)
    }
  })
})
