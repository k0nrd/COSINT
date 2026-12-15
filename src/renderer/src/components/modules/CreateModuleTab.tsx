/**
 * Onglet « Créer un module » du Market : génère un module personnel à partir d'une URL
 * modèle (`https://site.tld/{target}`). Validation en direct, champ par champ, miroir
 * de validateNewModuleRequest (le processus principal revalide de toute façon).
 */
import { useMemo, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import {
  MODULE_KINDS,
  validateNewModuleRequest,
  type ModuleKind
} from '@shared/cosintModules'
import { modulesApi, useModules, type CreateModuleDraft } from '@/store/modules'
import { useMarket } from '@/store/market'
import { useToasts } from '@/store/toasts'
import { t, type MessageKey } from '@/i18n'
import {
  checkNewModuleForm,
  deriveSlug,
  kindLabel,
  previewUrl,
  type NewModuleField,
  type NewModuleForm
} from './moduleUi'

interface CreateModuleTabProps {
  canEdit: boolean
  defaultAuthor: string
}

export function CreateModuleTab({ canEdit, defaultAuthor }: CreateModuleTabProps): JSX.Element {
  const status = useModules((state) => state.status)
  const modules = useModules((state) => state.modules)
  const setMarketTab = useMarket((state) => state.setTab)
  const pushToast = useToasts((state) => state.push)
  const setCreateDraft = useModules((state) => state.setCreateDraft)

  // Saisie, création en cours et résultat vivent dans store/modules : l'onglet est démonté
  // à chaque changement d'onglet (« Configurer l'environnement »…) et à la fermeture du
  // Market, y compris PENDANT une création ; rien ne doit être perdu ni rester périmé.
  const stored = useModules((state) => state.createDraft)
  const submitting = useModules((state) => state.createSubmitting)
  const created = useModules((state) => state.createResult)
  const failure = useModules((state) => state.createError)
  const blank = useMemo<CreateModuleDraft>(
    () => ({
      form: {
        name: '',
        slug: '',
        kind: 'username',
        targets: ['username'],
        urlTemplate: 'https://',
        author: defaultAuthor,
        contact: ''
      },
      // Le slug suit le nom tant que l'utilisateur ne l'a pas modifié lui-même.
      slugEdited: false,
      example: 'john_doe'
    }),
    [defaultAuthor]
  )
  const draft = stored ?? blank
  const form: NewModuleForm = draft.form
  const example = draft.example
  /** Brouillon du store au moment de l'appel (deux saisies dans le même rendu comprises). */
  const currentDraft = (): CreateModuleDraft => useModules.getState().createDraft ?? blank
  const [touched, setTouched] = useState<Partial<Record<NewModuleField, boolean>>>({})
  // Vrai après une tentative d'envoi : affiche la liste des champs à compléter.
  const [attempted, setAttempted] = useState(false)

  const existingSlugs = useMemo(() => modules.map((m) => m.slug), [modules])
  const errors = checkNewModuleForm(form, existingSlugs)
  const valid = Object.keys(errors).length === 0 && validateNewModuleRequest(form) !== null
  const envReady = status?.envReady === true

  const update = (patch: Partial<NewModuleForm>, slugEdited?: boolean): void => {
    const current = currentDraft()
    const edited = slugEdited ?? current.slugEdited
    const next = { ...current.form, ...patch }
    if (patch.name !== undefined && !edited) next.slug = deriveSlug(patch.name)
    setCreateDraft({ form: next, slugEdited: edited, example: current.example })
    if (useModules.getState().createError !== null) useModules.getState().clearCreateError()
  }
  const touch = (field: NewModuleField): void => setTouched((current) => ({ ...current, [field]: true }))
  const errorOf = (field: NewModuleField): JSX.Element | null => {
    const key = errors[field]
    if (!key || !touched[field]) return null
    return <p className="bd-modform__error">{t(key)}</p>
  }

  const toggleTarget = (kind: ModuleKind, on: boolean): void => {
    touch('targets')
    update({
      targets: on
        ? MODULE_KINDS.filter((k) => k === kind || form.targets.includes(k))
        : form.targets.filter((k) => k !== kind)
    })
  }

  const submit = async (): Promise<void> => {
    setTouched({ name: true, slug: true, targets: true, urlTemplate: true, author: true, contact: true })
    setAttempted(true)
    const request = validateNewModuleRequest(form)
    if (!request || !valid || !modulesApi() || !canEdit) return
    // Brouillon posé avant l'appel (formulaire envoyé tel quel, sans aucune saisie) : le
    // store le vide à la réussite.
    setCreateDraft(currentDraft())
    // La suite s'exécute même si l'onglet a été quitté entre-temps : store/modules tient
    // l'encart de réussite, l'échec, le verrou du bouton et le brouillon vidé.
    const result = await useModules.getState().submitCreate(request)
    if (!result || !result.ok) return
    pushToast(t('modules.create.success', { slug: result.slug }), 'success')
    setTouched({})
    setAttempted(false)
    // Le nouveau module apparaît aussi dans le Catalogue (état « Personnel »).
    void useMarket.getState().refresh()
  }

  const openFolder = async (slug: string): Promise<void> => {
    const ok = await modulesApi()?.modulesOpenFolder(slug)
    if (!ok) pushToast(t('modules.openFolderFailed'), 'error')
  }

  // Bouton jamais grisé pour un formulaire incomplet : un clic révèle les erreurs.
  const FIELD_LABELS: Record<NewModuleField, MessageKey> = {
    name: 'modules.create.name',
    slug: 'modules.create.slug',
    targets: 'modules.create.targets',
    urlTemplate: 'modules.create.urlTemplate',
    author: 'modules.create.author',
    contact: 'modules.create.contact'
  }
  const missing = (Object.keys(errors) as NewModuleField[]).map((field) => t(FIELD_LABELS[field]))

  const showPreview = form.urlTemplate.includes('{target}') && !errors.urlTemplate

  return (
    <form
      className="bd-modform"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <p className="bd-modform__intro">{t('modules.create.intro')}</p>

      {!canEdit && <p className="bd-modules__notice">{t('modules.create.readOnly')}</p>}
      {canEdit && !envReady && (
        <div className="bd-modules__notice">
          <p>{t('modules.create.needEnv')}</p>
          <button type="button" className="cm-btn cm-btn--sm" onClick={() => setMarketTab('env')}>
            {t('modules.goEnv')}
          </button>
        </div>
      )}

      {created && (
        <div className="bd-modform__success">
          <p>{t('modules.create.success', { slug: created.slug })}</p>
          <p className="cm-hint cm-mono bd-modform__path">{t('modules.create.where', { path: created.path })}</p>
          <p className="cm-hint">{t('modules.create.editHint')}</p>
          <button type="button" className="cm-btn cm-btn--sm" onClick={() => void openFolder(created.slug)}>
            <FolderOpen size={13} />
            {t('modules.openFolder')}
          </button>
        </div>
      )}

      <label className="cm-label" htmlFor="modform-name">
        {t('modules.create.name')}
      </label>
      <input
        id="modform-name"
        className="cm-input"
        value={form.name}
        maxLength={120}
        onChange={(event) => update({ name: event.target.value })}
        onBlur={() => touch('name')}
      />
      {errorOf('name')}

      <label className="cm-label" htmlFor="modform-slug">
        {t('modules.create.slug')}
      </label>
      <input
        id="modform-slug"
        className="cm-input cm-mono"
        value={form.slug}
        maxLength={64}
        onChange={(event) => {
          update({ slug: event.target.value.toLowerCase() }, true)
        }}
        onBlur={() => touch('slug')}
      />
      <p className="cm-hint">{t('modules.create.slugHint')}</p>
      {errorOf('slug')}

      <label className="cm-label" htmlFor="modform-kind">
        {t('modules.create.kind')}
      </label>
      <select
        id="modform-kind"
        className="cm-select"
        value={form.kind}
        onChange={(event) => update({ kind: event.target.value as ModuleKind })}
      >
        {MODULE_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {kindLabel(kind)}
          </option>
        ))}
      </select>

      <fieldset className="bd-modform__targets">
        <legend className="cm-label">{t('modules.create.targets')}</legend>
        {MODULE_KINDS.map((kind) => (
          <label key={kind} className="bd-modform__check">
            <input
              type="checkbox"
              checked={form.targets.includes(kind)}
              onChange={(event) => toggleTarget(kind, event.target.checked)}
            />
            {kindLabel(kind)}
          </label>
        ))}
      </fieldset>
      {errorOf('targets')}

      <label className="cm-label" htmlFor="modform-url">
        {t('modules.create.urlTemplate')}
      </label>
      <input
        id="modform-url"
        className="cm-input cm-mono"
        value={form.urlTemplate}
        placeholder="https://site.tld/@{target}"
        spellCheck={false}
        onChange={(event) => update({ urlTemplate: event.target.value })}
        onBlur={() => touch('urlTemplate')}
      />
      <p className="cm-hint">{t('modules.create.urlHint')}</p>
      {errorOf('urlTemplate')}
      <div className="bd-modform__preview">
        <label className="bd-modform__example">
          <span>{t('modules.create.example')}</span>
          <input
            className="cm-input"
            value={example}
            maxLength={64}
            onChange={(event) => setCreateDraft({ ...currentDraft(), example: event.target.value })}
          />
        </label>
        <div className="bd-modform__previewurl cm-mono" aria-live="polite">
          <span className="bd-modform__previewlabel">{t('modules.create.preview')}</span>
          {showPreview ? previewUrl(form.urlTemplate, example) : '—'}
        </div>
      </div>

      <label className="cm-label" htmlFor="modform-author">
        {t('modules.create.author')}
      </label>
      <input
        id="modform-author"
        className="cm-input"
        value={form.author}
        maxLength={120}
        onChange={(event) => update({ author: event.target.value })}
        onBlur={() => touch('author')}
      />
      {errorOf('author')}

      <label className="cm-label" htmlFor="modform-contact">
        {t('modules.create.contact')}
      </label>
      <input
        id="modform-contact"
        className="cm-input"
        value={form.contact}
        maxLength={200}
        onChange={(event) => update({ contact: event.target.value })}
        onBlur={() => touch('contact')}
      />
      {errorOf('contact')}

      {attempted && missing.length > 0 && (
        <p className="bd-modform__error" role="alert">
          {t('modules.create.incomplete', { fields: missing.join(', ') })}
        </p>
      )}
      {failure && <p className="bd-modform__error">{t('modules.create.failed', { error: failure })}</p>}

      <div className="bd-modform__submit">
        <button
          type="submit"
          className="cm-btn cm-btn--primary"
          disabled={!canEdit || !envReady || submitting}
        >
          {submitting ? t('modules.create.creating') : t('modules.create.submit')}
        </button>
      </div>
    </form>
  )
}
