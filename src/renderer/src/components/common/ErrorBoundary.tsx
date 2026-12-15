/**
 * v2.0 (lot L4, constat I10) — filet d'erreur de React : une erreur pendant l'affichage ne
 * remplace plus que ce qui a planté, au lieu de vider toute la fenêtre.
 *
 * Premier composant en classe du dépôt : React n'offre pas de filet d'erreur sous forme de
 * hook. Posé à quatre endroits :
 *  - `root` (main.tsx) : écran plein, « Recharger la fenêtre » et « Copier le détail ».
 *    Il porte `data-crash-scope="root"`, que lit le test de démarrage (COSINT_SMOKE) ;
 *  - `modal` (corps de `Modal`) : un encart dans la fenêtre ; le ✕ et Échap de `Modal`
 *    marchent toujours. Limite : une erreur dans le corps de fonction du dialogue lui-même
 *    appartient au parent et remonte jusqu'à la racine ;
 *  - `viewer` (visionneuses de fichier et d'images) : une petite fenêtre « Fermer » (Échap) ;
 *  - `node` (chaque nœud du tableau, `components/nodes/NodeGuard.tsx`) : repli sur mesure.
 *
 * Sans erreur, `render()` rend les enfants tels quels, sans élément autour : le DOM et le CSS
 * existants ne changent pas. `resetKey` efface l'erreur quand sa valeur change ; tant qu'il
 * n'y a pas d'erreur, les enfants ne sont jamais remontés (pas de `key`).
 *
 * Le repli ne dépend d'aucun store ni d'aucun contexte : seulement `t()` (qui retombe seul sur
 * le français) et `window.cosint`, sous garde. « Copier le détail » ne copie que le rapport
 * déjà masqué (`lib/crashReport.ts`) et affiche lui-même le résultat : après un plantage à la
 * racine, les toasts ne s'affichent plus.
 */
import {
  Component,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ErrorInfo,
  type ReactNode,
  type RefObject
} from 'react'
import type { RendererErrorReport } from '@shared/errorReport'
import { t } from '@/i18n'
import { buildCrashReport, crashDetailText, reportCrash } from '@/lib/crashReport'
import './errorBoundary.css'

export type BoundaryScope = 'root' | 'modal' | 'viewer' | 'node'

export interface ErrorBoundaryProps {
  scope: BoundaryScope
  children?: ReactNode
  /** Une valeur différente (comparée par `Object.is`) efface l'erreur affichée. */
  resetKey?: unknown
  /** Visionneuse : action du bouton « Fermer » et d'Échap. */
  onClose?: () => void
  /** Repli sur mesure (nœuds du tableau), à la place du repli de `scope`. */
  fallback?: ReactNode
}

export interface ErrorBoundaryState {
  failed: boolean
  /** Valeur levée : gardée en mémoire seulement, jamais affichée ni copiée telle quelle. */
  error: unknown
  /** Rapport masqué (rempli par `componentDidCatch`). */
  report: RendererErrorReport | null
  /** Heure du plantage (ms). */
  at: number
}

function clearedState(): ErrorBoundaryState {
  return { failed: false, error: null, report: null, at: 0 }
}

/**
 * Faut-il effacer l'erreur ? Seulement si elle était DÉJÀ affichée avant cette mise à jour
 * et que la clé a changé : une erreur survenue pendant la mise à jour même qui change la clé
 * n'est pas réessayée aussitôt (sinon un nœud illisible replanterait en boucle).
 */
export function shouldResetBoundary(prevFailed: boolean, failed: boolean, prevKey: unknown, nextKey: unknown): boolean {
  return prevFailed && failed && !Object.is(prevKey, nextKey)
}

function pageHref(): string | undefined {
  try {
    return typeof window !== 'undefined' ? window.location?.href : undefined
  } catch {
    return undefined
  }
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = clearedState()

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { failed: true, error, report: null }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    try {
      const report = reportCrash({ kind: 'boundary', scope: this.props.scope, error, componentStack: info?.componentStack })
      this.setState({ report, at: Date.now() })
    } catch {
      // le rapport est un plus : le repli s'affiche de toute façon
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps, prevState: ErrorBoundaryState): void {
    if (shouldResetBoundary(prevState.failed, this.state.failed, prevProps.resetKey, this.props.resetKey)) {
      this.setState(clearedState())
    }
  }

  /** Texte de « Copier le détail », calculé au clic : rapport déjà masqué seulement. */
  private detail = (): string => {
    const { report, error, at } = this.state
    const masked = report ?? buildCrashReport({ kind: 'boundary', scope: this.props.scope, error }, pageHref())
    return crashDetailText(masked, at || Date.now())
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    if (this.props.fallback !== undefined) return this.props.fallback
    switch (this.props.scope) {
      case 'root':
        return <RootCrash detail={this.detail} />
      case 'viewer':
        return <ViewerCrash detail={this.detail} onClose={this.props.onClose} />
      default:
        return <PanelCrash detail={this.detail} scope={this.props.scope} />
    }
  }
}

type CopyStatus = 'idle' | 'copied' | 'failed'

/** « Copier le détail » par le canal existant `copyText` ; le bouton affiche le résultat. */
function CopyDetailButton({ detail }: { detail: () => string }): JSX.Element {
  const [status, setStatus] = useState<CopyStatus>('idle')
  const copy = (): void => {
    let pending: Promise<unknown>
    try {
      const api = typeof window !== 'undefined' ? (window as { cosint?: { copyText?: unknown } }).cosint : undefined
      const copyText = api?.copyText
      if (typeof copyText !== 'function') throw new Error('copyText unavailable')
      pending = Promise.resolve(copyText.call(api, detail()))
    } catch {
      setStatus('failed')
      return
    }
    void pending.then(
      (ok) => setStatus(ok === true ? 'copied' : 'failed'),
      () => setStatus('failed')
    )
  }
  const label =
    status === 'copied' ? t('safety.crash.copied') : status === 'failed' ? t('safety.crash.copyFailed') : t('safety.crash.copy')
  return (
    <button type="button" className="cm-btn" onClick={copy}>
      {label}
    </button>
  )
}

/**
 * Focus sur le bouton principal du repli. Dans un effet, pas par `autoFocus` : les effets de
 * nettoyage du contenu qui a planté (retour du focus à l'élément d'origine) passent avant.
 */
function useInitialFocus(): RefObject<HTMLButtonElement> {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    try {
      ref.current?.focus({ preventScroll: true })
    } catch {
      // élément déjà retiré
    }
  }, [])
  return ref
}

/** Racine : toute la fenêtre a planté. */
function RootCrash({ detail }: { detail: () => string }): JSX.Element {
  const reloadRef = useInitialFocus()
  const reload = (): void => {
    try {
      window.location.reload()
    } catch {
      // rien d'autre à tenter
    }
  }
  return (
    <div className="cm-crash cm-crash--root" role="alert" data-crash-scope="root">
      <div className="cm-crash__card">
        <h1 className="cm-crash__title">{t('safety.crash.title')}</h1>
        <p className="cm-crash__body">{t('safety.crash.body')}</p>
        <div className="cm-crash__actions">
          <button ref={reloadRef} type="button" className="cm-btn cm-btn--primary" onClick={reload}>
            {t('safety.crash.reload')}
          </button>
          <CopyDetailButton detail={detail} />
        </div>
        <p className="cm-crash__privacy">{t('safety.crash.privacy')}</p>
      </div>
    </div>
  )
}

/** Corps d'une fenêtre (ou nœud sans repli propre) : un encart. */
function PanelCrash({ detail, scope }: { detail: () => string; scope: BoundaryScope }): JSX.Element {
  return (
    <div className="cm-crash cm-crash--panel" role="alert" data-crash-scope={scope}>
      <p className="cm-crash__title">{t('safety.panel.title')}</p>
      <p className="cm-crash__body">{t('safety.panel.body')}</p>
      <div className="cm-crash__actions">
        <CopyDetailButton detail={detail} />
      </div>
      <p className="cm-crash__privacy">{t('safety.crash.privacy')}</p>
    </div>
  )
}

/** Un fichier lâché sur le repli ne doit pas tomber sur le tableau en dessous. */
function blockDrop(event: DragEvent): void {
  event.preventDefault()
  event.stopPropagation()
  event.dataTransfer.dropEffect = 'none'
}

/**
 * Visionneuse : petite fenêtre centrée (classes de `Modal`, sans importer `Modal`, qui importe
 * ce fichier). Échap ferme, en phase de capture comme les visionneuses.
 */
function ViewerCrash({ detail, onClose }: { detail: () => string; onClose?: () => void }): JSX.Element {
  const closeRef = useInitialFocus()
  useEffect(() => {
    if (!onClose) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  const title = t('safety.viewer.title')
  return (
    <div
      className="cm-modal-overlay"
      data-crash-scope="viewer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.()
      }}
      onDragOver={blockDrop}
      onDrop={blockDrop}
    >
      <div className="cm-modal cm-crash cm-crash--viewer" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="cm-modal__header">
          <h2 className="cm-modal__title">{title}</h2>
        </div>
        <div className="cm-modal__body">
          <p className="cm-crash__body">{t('safety.panel.body')}</p>
          <p className="cm-crash__privacy">{t('safety.crash.privacy')}</p>
        </div>
        <div className="cm-modal__footer">
          <CopyDetailButton detail={detail} />
          {onClose && (
            <button ref={closeRef} type="button" className="cm-btn cm-btn--primary" onClick={onClose}>
              {t('common.close')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
