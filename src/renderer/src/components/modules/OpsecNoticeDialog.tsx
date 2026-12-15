/**
 * v2.0 — rappel « adresse IP / VPN » (OPSEC) : confirmation affichée avant une recherche
 * qui quitte le poste (store/opsecNotice décide QUAND ; ce composant ne fait qu'afficher
 * la demande en cours et rendre la réponse).
 *
 * Ordre : titre, ce qui va partir, les paragraphes — adresse IP (body1) ; photos de profil
 * téléchargées ensuite et le réglage qui l'évite, seulement si ce réglage est coché ; « COSINT
 * n'anonymise rien » (body2) ; signature « cosint » des requêtes des modules et des photos
 * (User-Agent, version 2 du rappel), seulement si au moins un module est lancé — un add-on
 * lancé seul envoie le User-Agent de son propre outil, la phrase serait fausse ; avec modules
 * et add-on, elle est affichée. Add-on lancé seul, photos activées : la même signature, limitée
 * aux photos que COSINT télécharge ensuite (userAgentPhotos) — ; VPN (body3) ; mode
 * « 100 % local » (body4) —, la case
 * « Ne plus afficher », les boutons. Le bouton par défaut est « Annuler » (focus à l'ouverture) et Échap
 * annule : le rappel ne peut pas être accepté par réflexe avec Entrée. Un clic hors du
 * cadre annule aussi. La case n'est retenue que si la recherche est lancée.
 *
 * Échap est pris en phase de CAPTURE et n'atteint pas les autres fenêtres ouvertes
 * dessous (fenêtre des résultats…) : il n'annule que ce rappel. L'overlay
 * `.cm-modal-overlay` neutralise déjà les raccourcis du tableau.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ShieldAlert, X } from 'lucide-react'
import { getLocale, t } from '@/i18n'
import { useOpsecNotice, type OpsecNoticePending } from '@/store/opsecNotice'
import { useSettings } from '@/store/settings'

const LEAD: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 8,
  margin: '0 0 12px',
  fontSize: 12.5,
  lineHeight: 1.5,
  fontWeight: 600
}
const PARAGRAPH: CSSProperties = { margin: '0 0 10px', fontSize: 12.5, lineHeight: 1.55 }
const CHECK: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 7,
  marginTop: 6,
  fontSize: 12.5,
  cursor: 'pointer'
}

/** Retire la ponctuation finale d'un texte inséré avant le point de la phrase. */
function withoutFinalDot(text: string): string {
  return text.replace(/[.\s]+$/u, '')
}

export function OpsecNoticeDialog(): JSX.Element | null {
  const pending = useOpsecNotice((state) => state.pending)
  const answer = useOpsecNotice((state) => state.answer)
  // Photos de profil : le paragraphe n'est affiché que si elles seront téléchargées
  // (réglage coché) — décoché, aucune photo ne part, le texte serait faux.
  const profilePhotos = useSettings((state) => state.profilePhotos !== false)
  // La case est attachée à LA demande pour laquelle elle a été cochée : une nouvelle
  // demande l'affiche décochée dès son premier rendu (jamais l'état d'un rappel précédent).
  const [tickedFor, setTickedFor] = useState<OpsecNoticePending | null>(null)
  const dontShow = pending !== null && tickedFor === pending
  const cancelRef = useRef<HTMLButtonElement>(null)

  // Nouvelle demande : focus sur « Annuler ».
  useEffect(() => {
    if (!pending) {
      setTickedFor(null)
      return
    }
    cancelRef.current?.focus()
  }, [pending])

  useEffect(() => {
    if (!pending) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      answer(false, false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [pending, answer])

  // Le tableau se ferme pendant la demande : elle est annulée (rien n'est lancé, rien
  // n'est écrit), elle ne doit pas réapparaître à l'ouverture d'un autre tableau.
  useEffect(() => () => useOpsecNotice.getState().answer(false, false), [])

  if (!pending) return null
  const { context } = pending
  const cancel = (): void => answer(false, false)
  const title = t('modules.opsec.title')
  const contacts = context.contacts ? withoutFinalDot(context.contacts[getLocale()] ?? context.contacts.fr) : ''
  // Au moins un module en ligne est lancé (opsecContext ne nomme et ne compte que ceux qui
  // déclenchent le rappel) ; sans add-on, la demande vient forcément de modules.
  const modulesLaunched = context.names !== '' || context.count > 0 || context.addonName === null

  return (
    <div className="cm-modal-overlay" onMouseDown={cancel}>
      <div
        className="cm-modal"
        style={{ width: 'min(560px, calc(100vw - 2 * var(--cm-modal-gx, 24px)))' }}
        onMouseDown={(event) => event.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        aria-describedby="opsec-notice-body"
      >
        <div className="cm-modal__header">
          <h2 className="cm-modal__title">{title}</h2>
          <button
            className="cm-btn cm-btn--ghost cm-btn--icon"
            onClick={cancel}
            title={t('modules.opsec.cancel')}
            aria-label={t('modules.opsec.cancel')}
          >
            <X size={16} />
          </button>
        </div>
        <div className="cm-modal__body" id="opsec-notice-body">
          {context.names !== '' && (
            <p style={LEAD} data-opsec="context">
              <ShieldAlert size={16} aria-hidden="true" style={{ flex: 'none', marginTop: 1 }} />
              <span>{t('modules.opsec.context', { names: context.names, count: context.count })}</span>
            </p>
          )}
          {context.addonName !== null && (
            <p style={LEAD} data-opsec="context-addon">
              <ShieldAlert size={16} aria-hidden="true" style={{ flex: 'none', marginTop: 1 }} />
              <span>{t('modules.opsec.contextAddon', { names: context.addonName, contacts })}</span>
            </p>
          )}
          <p style={PARAGRAPH}>{t('modules.opsec.body1')}</p>
          {profilePhotos && (
            <p style={PARAGRAPH} data-opsec="photos">
              {t('modules.opsec.photos')}
            </p>
          )}
          <p style={PARAGRAPH}>{t('modules.opsec.body2')}</p>
          {modulesLaunched ? (
            <p style={PARAGRAPH} data-opsec="user-agent">
              {t('modules.opsec.userAgent')}
            </p>
          ) : (
            profilePhotos && (
              <p style={PARAGRAPH} data-opsec="user-agent-photos">
                {t('modules.opsec.userAgentPhotos')}
              </p>
            )
          )}
          <p style={PARAGRAPH}>{t('modules.opsec.body3')}</p>
          <p style={PARAGRAPH}>{t('modules.opsec.body4b')}</p>
          <label style={CHECK}>
            <input
              type="checkbox"
              checked={dontShow}
              onChange={(event) => setTickedFor(event.target.checked ? pending : null)}
              style={{ accentColor: 'var(--accent)', cursor: 'pointer' }}
            />
            {t('modules.opsec.dontShow')}
          </label>
        </div>
        <div className="cm-modal__footer">
          <button ref={cancelRef} className="cm-btn" onClick={cancel} autoFocus data-opsec="cancel">
            {t('modules.opsec.cancel')}
          </button>
          <button className="cm-btn cm-btn--primary" onClick={() => answer(true, dontShow)} data-opsec="run">
            {t('modules.opsec.run')}
          </button>
        </div>
      </div>
    </div>
  )
}
