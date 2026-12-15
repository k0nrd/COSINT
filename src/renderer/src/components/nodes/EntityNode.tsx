/**
 * Nœud fiche entité (§3) : icône du gabarit, étiquette « Catégorie · Type » + titre
 * éditable, aperçu des premiers champs renseignés. Le détail complet des champs
 * s'édite dans le panneau Détails.
 *
 * v2.0 — modes d'affichage des images (lib/entityImages.ts `entityNodeImages`) :
 *  - bannière : bande pleine largeur de 72 px en haut de la fiche ;
 *  - photo de profil : ronde, 36 px à la place de la pastille d'icône, ou 44 px posée
 *    à cheval sur la bannière, au-dessus de l'étiquette et du titre ;
 *  - image dans la fiche : la première sert de couverture (inchangée), « +N » = images
 *    non montrées.
 * Clic sur une image → visionneuse sur CETTE image ; clic droit (ou Maj+F10 / touche
 * Menu quand elle a le focus) → menu de l'image (BoardView, flow/EntityImageMenu.tsx).
 * Fiche « Compte / profil » : « @pseudo » sous le titre et présentation en paragraphe
 * (lib/entityNodeLayout.ts). Un champ « État » (ou l'ancien « Vérification ») s'affiche
 * en pastille « Confirmé » / « À vérifier ».
 */
import {
  memo,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from 'react'
import { Image as ImageIcon, ImagePlus, ListChecks } from 'lucide-react'
import { t, type MessageKey } from '@/i18n'
import { resolveType } from '@/lib/entityTypes'
import { resolveNodeIcon } from '@/lib/entities'
import { colorHex, withAlpha } from '@/lib/colors'
import { useBoardContext } from '@/flow/BoardContext'
import { entityNodeImages } from '@/lib/entityImages'
import { ACCOUNT_ENTITY_TYPE, displayLinkText, entityNodeParts } from '@/lib/entityNodeLayout'
import { resultBadgeHint, stateFieldBadge } from '@/lib/resultState'
import { useEntityImageSrc } from '@/components/board/EntityGallery'
import { dragCarriesImages } from '@/flow/entityImageActions'
import { contextMenuPoint, IMAGE_REF_ATTR, imageRefAttr } from '@/flow/EntityImageMenu'
import { useEntityLightbox } from '@/store/entityLightbox'
import { ResultsCardBody } from '@/components/modules/results/ResultsCardBody'
import type { CosintNodeProps } from '@/flow/flowTypes'
import type { EntityField, EntityImage } from '@/types'
import { NodeShell } from './NodeShell'
import { EntityIcon } from './entityIcons'
import './entity.css'

/** Clé i18n du libellé d'un type de taxonomie (tous les types ont une clé). */
export function entityTypeLabelKey(typeId: string): MessageKey {
  return `entityType.${typeId}` as MessageKey
}

/** Valeurs techniques affichées en monospace. */
function isMonoField(field: EntityField): boolean {
  return field.kind === 'url' || field.kind === 'email' || field.kind === 'phone'
}

/**
 * Valeur d'un champ dans la grille du nœud : pastille « Confirmé » / « À vérifier » pour
 * un champ État (ou l'ancien Vérification), adresse raccourcie sur une ligne pour le lien
 * d'un compte, sinon le texte tel quel (retours à la ligne préservés).
 */
export function EntityFieldValue({ field, account }: { field: EntityField; account: boolean }): JSX.Element {
  const badge = stateFieldBadge(field)
  if (badge) {
    return (
      <span className="nd-entity-field-value">
        <span className={`nd-entity-pill nd-entity-pill--${badge}`} title={resultBadgeHint(badge)}>
          {field.value.trim()}
        </span>
      </span>
    )
  }
  if (account && (field.kind === 'url' || field.kind === 'social') && /^https?:\/\//i.test(field.value.trim())) {
    return (
      <span className="nd-entity-field-value nd-entity-field-value--link cm-mono" title={field.value}>
        {displayLinkText(field.value)}
      </span>
    )
  }
  return (
    <span
      className={isMonoField(field) ? 'nd-entity-field-value cm-mono' : 'nd-entity-field-value'}
      title={field.value}
    >
      {field.value}
    </span>
  )
}

/**
 * Titre éditable au double-clic (brouillon local, commit blur/Entrée, Échap
 * annule). Partagé avec SourceNode.
 */
export function InlineTitle({
  nodeId,
  value,
  fallback
}: {
  nodeId: string
  value: string
  /** Texte estompé affiché quand le titre est vide (ex. nom du type). */
  fallback: string
}): JSX.Element {
  const { updateNodeData } = useBoardContext()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  // Échap annule : le blur qui suit ne doit pas committer.
  const cancelledRef = useRef(false)

  const commit = (): void => {
    setEditing(false)
    const next = draft.trim()
    if (next !== value) updateNodeData(nodeId, { title: next })
  }

  // Commit-on-unmount : préserve le brouillon si le nœud est démonté pendant
  // l'édition (ex. un pair le sort du viewport, `onlyRenderVisibleElements`).
  const state = useRef({ editing, draft, value, updateNodeData })
  state.current = { editing, draft, value, updateNodeData }
  useEffect(
    () => () => {
      const s = state.current
      const next = s.draft.trim()
      if (s.editing && !cancelledRef.current && next !== s.value) {
        try {
          s.updateNodeData(nodeId, { title: next })
        } catch {
          /* document en cours de destruction */
        }
      }
    },
    [nodeId]
  )

  if (editing) {
    return (
      <input
        className="nodrag nd-inline-input nd-entity-title-input"
        value={draft}
        placeholder={fallback}
        autoFocus
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (!cancelledRef.current) commit()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          } else if (event.key === 'Escape') {
            event.stopPropagation()
            cancelledRef.current = true
            setEditing(false)
          }
        }}
      />
    )
  }

  const startEdit = (event: ReactMouseEvent): void => {
    // Ne pas laisser le double-clic remonter au canvas (menu d'ajout).
    event.stopPropagation()
    cancelledRef.current = false
    setDraft(value)
    setEditing(true)
  }

  return (
    <span
      className={value ? 'nd-entity-title' : 'nd-entity-title nd-entity-title--empty'}
      title={value || fallback}
      onDoubleClick={startEdit}
    >
      {value || fallback}
    </span>
  )
}

export const EntityNode = memo(function EntityNode({ id, data, selected }: CosintNodeProps): JSX.Element {
  const board = data.board
  const { customTypeMap, handle, canEdit, openEntityImageMenu } = useBoardContext()
  const typeId = board.entityType ?? 'generic_other'
  // §2 v1.8 : résolution unifiée (taxonomie + types personnalisés du tableau).
  const resolved = resolveType(typeId, customTypeMap)
  // §6 v1.9 : l'icône propre au nœud prime sur celle du type.
  const iconName = resolveNodeIcon(board.icon, resolved.icon)
  const categoryName = resolved.categoryLabel
  const hex = colorHex(board.color || resolved.color)
  // v2.0 — fiche de résultats (liste d'un outil) : reconnue par la SEULE présence de la
  // liste ; ni image, ni aperçu de champs, ni dépôt d'images.
  const results = board.results
  const account = !results && typeId === ACCOUNT_ENTITY_TYPE
  // Aperçu personnalisable (§6bis) : champs choisis par l'utilisateur (œil +
  // réordonnancement), ou à défaut tous les champs renseignés ; pour un compte, le pseudo
  // et la présentation quittent la grille (ligne « @pseudo », paragraphe).
  const parts = entityNodeParts(board)
  const preview = parts.fields

  // §2 v1.9 (galerie) + v2.0 (modes) : photo de profil, bannière et couverture (première
  // image « dans la fiche ») ; « +N » = images non montrées. Hash de fichier (chunks P2P)
  // OU, avant migration, data-URL inline affichée directement.
  const images = results ? [] : (board.images ?? [])
  const { avatar, banner, cover, hidden, firstHiddenIndex } = entityNodeImages(images)
  // Même résolution que la galerie : transfert en erreur ou hash non-image → message
  // d'échec (jamais « réception… » indéfiniment).
  const avatarImage = useEntityImageSrc(handle, avatar ? avatar.hash : null)
  const bannerImage = useEntityImageSrc(handle, banner ? banner.hash : null)
  const { src: coverSrc, failed: coverFailed } = useEntityImageSrc(handle, cover ? cover.hash : null)
  const openLightbox = useEntityLightbox((state) => state.open)
  // Clic SANS glisser sur la couverture → visionneuse (un déplacement du nœud saisi
  // par l'image n'ouvre rien ; Ctrl/Maj restent la multi-sélection).
  const pressAt = useRef<{ x: number; y: number } | null>(null)
  const openFromClick = (event: ReactMouseEvent, index: number): void => {
    const start = pressAt.current
    pressAt.current = null
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey) return
    // Pas d'appui reçu (ex. mode « Dessiner le tracé », qui capte l'appui en amont) ou
    // appui suivi d'un glisser : ce n'est pas un clic d'ouverture.
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
    event.stopPropagation()
    openLightbox(id, index)
  }
  /**
   * Interactions communes aux trois images du nœud : clic → visionneuse sur l'image (son
   * rang réel dans la galerie) ; Entrée/Espace au clavier → idem ; clic droit (ou Maj+F10 /
   * touche Menu) → menu de l'image, visiteur compris. L'image est focalisable : le menu
   * reste joignable sans souris.
   */
  const imageProps = (image: EntityImage, label: string) => ({
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': label,
    // Retrouvée par le menu pour lui rendre le focus après un changement de mode.
    [IMAGE_REF_ATTR]: imageRefAttr(image.hash),
    title: t('entity.imageOpen'),
    onPointerDown: (event: ReactMouseEvent) => {
      pressAt.current = { x: event.clientX, y: event.clientY }
    },
    onClick: (event: ReactMouseEvent) => openFromClick(event, images.indexOf(image)),
    onKeyDown: (event: ReactKeyboardEvent) => {
      if (event.target !== event.currentTarget) return
      if (event.key === 'Enter' || event.key === ' ') {
        // Pas de sélection du nœud par React Flow (Entrée/Espace) : la touche ouvre l'image.
        event.preventDefault()
        event.stopPropagation()
        openLightbox(id, images.indexOf(image))
      }
    },
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
      // Ni menu natif, ni menu du nœud (React Flow) : le menu propre à l'image.
      event.preventDefault()
      event.stopPropagation()
      const at = contextMenuPoint(event)
      openEntityImageMenu({ nodeId: id, hash: image.hash, clientX: at.x, clientY: at.y })
    }
  })
  // Badge « +N » (images non montrées) : ouvre la visionneuse sur la première d'entre elles.
  const moreBadge =
    hidden > 0 ? (
      <span
        className="nd-entity-image__more"
        title={t('entity.imageMore', { count: hidden })}
        onPointerDown={(event) => {
          pressAt.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={(event) => openFromClick(event, Math.max(0, firstHiddenIndex))}
      >
        +{hidden}
      </span>
    ) : null
  // Survol d'un glisser de fichiers image : le nœud s'illumine (« déposer pour
  // attacher ») ; le DÉPÔT lui-même est traité par BoardView (repérage du nœud sous
  // le point de dépôt), qui attache alors les images au lieu de créer des nœuds.
  const [dropActive, setDropActive] = useState(false)
  const dragDepth = useRef(0)
  const onDragEnter = (event: DragEvent): void => {
    if (!canEdit || results || !dragCarriesImages(event.dataTransfer)) return
    dragDepth.current++
    setDropActive(true)
  }
  const onDragLeave = (): void => {
    if (dragDepth.current === 0) return
    dragDepth.current--
    if (dragDepth.current === 0) setDropActive(false)
  }
  const endDrag = (): void => {
    dragDepth.current = 0
    setDropActive(false)
  }

  return (
    // Enveloppe sans boîte (`display: contents`) : ne capte que les évènements de
    // glisser-déposer qui remontent du nœud, sans toucher à sa mise en page.
    <div className="nd-entity-dnd" onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDrop={endDrag}>
      <NodeShell
        id={id}
        board={board}
        selected={selected}
        className={results ? 'nd-entity nd-entity--results' : 'nd-entity'}
      >
        {banner && (
          <div className="nd-entity-banner" {...imageProps(banner, t('entity.imageDisplay.banner'))}>
            {bannerImage.src ? (
              <img className="nd-entity-banner__img" src={bannerImage.src} alt="" draggable={false} />
            ) : (
              <div
                className={`nd-entity-image__ph${bannerImage.failed ? ' nd-entity-image__ph--failed' : ''}`}
              >
                <ImageIcon size={16} />
                <span>{bannerImage.failed ? t('image.transferError') : t('image.receiving')}</span>
              </div>
            )}
            {/* « +N » sur la bannière seulement s'il n'y a pas de couverture pour le porter. */}
            {!cover && moreBadge}
          </div>
        )}
        <div className={`nd-entity-head${banner && avatar ? ' nd-entity-head--stacked' : ''}`}>
          {avatar ? (
            <span
              className={`nd-entity-avatar${banner ? ' nd-entity-avatar--lg' : ''}${
                avatarImage.failed ? ' nd-entity-avatar--failed' : ''
              }`}
              {...imageProps(avatar, t('entity.imageDisplay.avatar'))}
            >
              {avatarImage.src ? (
                <img className="nd-entity-avatar__img" src={avatarImage.src} alt="" draggable={false} />
              ) : (
                <ImageIcon size={banner ? 16 : 14} aria-hidden="true" />
              )}
            </span>
          ) : account ? (
            // Compte sans photo de profil : pastille ronde en pointillés (« pas de photo »).
            <span
              className="nd-entity-ico nd-entity-ico--account"
              style={{ color: hex, borderColor: withAlpha(hex, 0.6) }}
            >
              <EntityIcon icon={iconName} size={13} />
            </span>
          ) : (
            <span className="nd-entity-ico" style={{ background: withAlpha(hex, 0.16), color: hex }}>
              {results && !board.icon ? <ListChecks size={13} /> : <EntityIcon icon={iconName} size={13} />}
            </span>
          )}
          <div className="nd-entity-head-text">
            {/* Refonte UI : « Catégorie · Type » en étiquette (le badge de pied est
                retiré). Titre vide → le type sert déjà de titre estompé : on n'affiche
                alors que la catégorie, sans redite. */}
            {results ? (
              <span className="nd-entity-cat">{`${t('modules.results.kicker')} · ${results.tool}`}</span>
            ) : (categoryName !== '' || board.title !== '') && (
              <span className="nd-entity-cat">
                {board.title === ''
                  ? categoryName
                  : categoryName !== ''
                    ? `${categoryName} · ${resolved.label}`
                    : resolved.label}
              </span>
            )}
            <InlineTitle
              nodeId={id}
              value={board.title}
              fallback={results ? results.autoTitle || results.tool : resolved.label}
            />
            {/* Compte : « @pseudo » sous le titre (sauf si le titre le contient déjà). */}
            {account && parts.handle !== null && (
              <span className="nd-entity-handle" title={`@${parts.handle}`}>
                @{parts.handle}
              </span>
            )}
          </div>
          {/* « +N » sans couverture ni bannière pour le porter (galerie atypique). */}
          {!cover && !banner && moreBadge && <span className="nd-entity-more-inline">{moreBadge}</span>}
        </div>
        {results && <ResultsCardBody nodeId={id} list={results} />}
        {account && parts.bio !== null && (
          // dir="auto" : une présentation en arabe ou en hébreu garde la ponctuation au bon bout.
          <p className="nd-entity-bio" title={parts.bio} dir="auto">
            {parts.bio}
          </p>
        )}
        {!results && cover && (
          <div className="nd-entity-image" {...imageProps(cover, t('entity.imageDisplay.inline'))}>
            {coverSrc ? (
              <img className="nd-entity-image__img" src={coverSrc} alt="" draggable={false} />
            ) : (
              <div
                className={`nd-entity-image__ph${coverFailed ? ' nd-entity-image__ph--failed' : ''}`}
              >
                <ImageIcon size={16} />
                <span>{coverFailed ? t('image.transferError') : t('image.receiving')}</span>
              </div>
            )}
            {moreBadge}
          </div>
        )}
        {!results && preview.length > 0 && (
          <div className="nd-entity-fields">
            {preview.map((field) => (
              <div key={field.id} className="nd-entity-field">
                <span className="nd-entity-field-label" title={field.label}>
                  {field.label}
                </span>
                <EntityFieldValue field={field} account={account} />
              </div>
            ))}
          </div>
        )}
        {dropActive && (
          <div className="nd-entity-dropover" aria-hidden>
            <ImagePlus size={18} />
            <span>{t('entity.imagesDropHere')}</span>
          </div>
        )}
      </NodeShell>
    </div>
  )
})
