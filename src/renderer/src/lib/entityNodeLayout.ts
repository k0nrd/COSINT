/**
 * v2.0 — mise en page d'une fiche entité sur le tableau : ce que le nœud montre en plus
 * de l'en-tête et des champs (photo de profil, bannière, couverture, « @pseudo » et
 * présentation d'un compte), et la hauteur que cela ajoute.
 *
 * Une seule source pour le RENDU (components/nodes/EntityNode.tsx) et l'ESTIMATION de
 * hauteur des fiches créées par une recherche (`estimateEntityCardHeight`, placement
 * sans chevauchement) : les deux lisent les mêmes règles.
 *
 * Module PUR (ni DOM ni Yjs) → testable sous Node (tests/entityNodeLayout.test.ts).
 */
import type { BoardNodeData, EntityField } from '@/types'
import { allTranslations } from '@/i18n'
import { visibleNodeFields } from '@/lib/entities'
import { entityNodeImages } from '@/lib/entityImages'

/** Type des fiches « Compte / profil » : seules à montrer « @pseudo » et la présentation. */
export const ACCOUNT_ENTITY_TYPE = 'account_profile'

/**
 * Hauteurs ajoutées (px). Volontairement un peu larges : surestimer espace un peu trop,
 * sous-estimer fait se chevaucher deux rangées de fiches.
 */
export const ENTITY_NODE_EXTRA = {
  /** Photo de profil seule (36 px au lieu de la pastille d'icône de 22 px). */
  avatar: 14,
  /** Bannière pleine largeur (72 px). */
  banner: 72,
  /** Photo de profil posée sur la bannière (44 px, dont 22 px au-dessus de l'en-tête). */
  bannerAvatar: 26,
  /** Ligne « @pseudo » sous le titre. */
  handle: 15,
  /** Présentation : hauteur d'une ligne, marge, nombre de lignes au plus, caractères par ligne. */
  bioLine: 17,
  bioPadding: 6,
  bioMaxLines: 3,
  bioCharsPerLine: 34,
  /** Image dans la fiche (couverture, 160 px au plus + espacement). */
  cover: 168
} as const

/* Libellés reconnus, toutes langues (une fiche peut venir d'un pair dans une autre langue).
   Calculés à la demande puis gardés : les dictionnaires sont figés à l'exécution. */
let handleLabels: ReadonlySet<string> | null = null
let bioLabels: ReadonlySet<string> | null = null
let platformLabels: ReadonlySet<string> | null = null

function isPlatformLabel(label: string): boolean {
  platformLabels ??= new Set(allTranslations('field.platform'))
  return platformLabels.has(label.trim())
}

function isHandleLabel(label: string): boolean {
  handleLabels ??= new Set([...allTranslations('modules.field.handle'), ...allTranslations('field.handle')])
  return handleLabels.has(label.trim())
}

function isBioLabel(label: string): boolean {
  bioLabels ??= new Set(allTranslations('modules.field.bio'))
  return bioLabels.has(label.trim())
}

/** Valeur d'un champ « Pseudo » / « Identifiant / @ » sans le « @ » de tête ; '' si vide. */
function handleValue(field: EntityField): string {
  return field.value.trim().replace(/^@/, '').trim()
}

/** Caractère qui prolonge un pseudo (« @god » n'est pas dans « @godzilla » ni « @god.fr »). */
const HANDLE_CHAR_RE = /[\p{L}\p{N}_.-]/u

/**
 * true si le titre montre déjà ce pseudo : il EST le pseudo (« god », « @god »), ou il
 * contient « @pseudo » comme mot entier (« Reddit — @god »). Une simple sous-chaîne ne
 * suffit pas : « Twitter — @john_smith » ne contient pas le pseudo « john », qui doit
 * alors rester visible sous le titre (son champ a quitté la grille).
 */
export function titleShowsHandle(title: string, handle: string): boolean {
  const text = title.trim().toLocaleLowerCase()
  const wanted = handle.toLocaleLowerCase()
  if (wanted === '') return false
  if (text.replace(/^@/, '') === wanted) return true
  const needle = `@${wanted}`
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    const next = text.charAt(at + needle.length)
    if (next === '' || !HANDLE_CHAR_RE.test(next)) return true
  }
  return false
}

/** Ce que le nœud montre de ses champs. */
export interface EntityNodeParts {
  /** Pseudo d'un compte (sans « @ ») affiché sous le titre ; null = pas de ligne. */
  handle: string | null
  /** Présentation d'un compte (paragraphe de 3 lignes au plus) ; null = pas de paragraphe. */
  bio: string | null
  /** Champs de la grille (champs visibles, moins le pseudo et la présentation d'un compte). */
  fields: EntityField[]
}

/**
 * Répartit les champs VISIBLES d'une fiche (l'œil du panneau Détails est respecté) entre
 * la grille et, pour un compte, la ligne « @pseudo » et le paragraphe de présentation.
 * Le champ pseudo quitte la grille même quand sa ligne n'est pas montrée : le titre le
 * contient déjà (« Reddit — @god »), le répéter serait du bruit.
 */
export function entityNodeParts(
  node: Pick<Partial<BoardNodeData>, 'entityType' | 'title' | 'fields'>
): EntityNodeParts {
  const visible = visibleNodeFields(node.fields ?? [])
  if (node.entityType !== ACCOUNT_ENTITY_TYPE) return { handle: null, bio: null, fields: visible }
  const handleField = visible.find((field) => isHandleLabel(field.label) && handleValue(field) !== '')
  const bioField = visible.find((field) => isBioLabel(field.label) && field.value.trim() !== '')
  const handle = handleField ? handleValue(handleField) : null
  // Titre qui contient déjà « @pseudo » (« Reddit — @god »), ou qui EST le pseudo : pas de redite.
  const inTitle = handle !== null && titleShowsHandle(node.title ?? '', handle)
  // Titre « Plateforme — @pseudo » (compte sans aperçu, maquette carte 5) : la ligne
  // « Plateforme » redirait le début du titre ; elle reste dans le panneau Détails.
  const title = (node.title ?? '').trim().toLocaleLowerCase()
  const platformField = inTitle
    ? visible.find((field) => {
        const value = field.value.trim().toLocaleLowerCase()
        return isPlatformLabel(field.label) && value !== '' && title.startsWith(value)
      })
    : undefined
  return {
    handle: inTitle ? null : handle,
    bio: bioField ? bioField.value.trim().replace(/\s+/g, ' ') : null,
    fields: visible.filter((field) => field !== handleField && field !== bioField && field !== platformField)
  }
}

/** Nombre de lignes estimé de la présentation (3 au plus). */
export function bioLineCount(bio: string): number {
  const length = [...bio].length
  if (length === 0) return 0
  return Math.min(ENTITY_NODE_EXTRA.bioMaxLines, Math.ceil(length / ENTITY_NODE_EXTRA.bioCharsPerLine))
}

/**
 * Hauteur ajoutée (px) par les images (photo de profil, bannière, couverture) et, pour un
 * compte, par la ligne « @pseudo » et la présentation. Les champs de la grille sont comptés
 * à part (`entityNodeParts(node).fields`).
 */
export function entityNodeExtraHeight(
  node: Pick<Partial<BoardNodeData>, 'entityType' | 'title' | 'fields' | 'images'>
): number {
  const { avatar, banner, cover } = entityNodeImages(node.images)
  let extra = 0
  if (banner) extra += ENTITY_NODE_EXTRA.banner + (avatar ? ENTITY_NODE_EXTRA.bannerAvatar : 0)
  else if (avatar) extra += ENTITY_NODE_EXTRA.avatar
  if (cover) extra += ENTITY_NODE_EXTRA.cover
  const parts = entityNodeParts(node)
  if (parts.handle !== null) extra += ENTITY_NODE_EXTRA.handle
  if (parts.bio !== null) {
    extra += bioLineCount(parts.bio) * ENTITY_NODE_EXTRA.bioLine + ENTITY_NODE_EXTRA.bioPadding
  }
  return extra
}

/** Texte affiché pour une adresse dans la grille d'un compte : sans schéma, sans « www. »
 *  ni barre finale (l'adresse complète reste en infobulle). */
export function displayLinkText(value: string): string {
  const trimmed = value.trim()
  const short = trimmed.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '')
  return short === '' ? trimmed : short
}
