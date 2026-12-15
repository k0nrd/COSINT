/**
 * v2.0 (T-0017, L9) — écran 2 « Que voulez-vous rechercher ? » : logique et application des packs.
 * Lot C. Testé dans tests/onboardingPacks.test.ts.
 *
 * Partie PURE (aucun store, aucun appel au main) :
 *  - chargement de la liste du Market (`packsLoadState`) ;
 *  - édition de la sélection : `setPackChecked` (décocher un pack décoche ses « à cocher
 *    vous-même », règle de T-0016 ; le recocher remet ceux qui étaient actifs), `setOptInChecked`,
 *    `optInLocked`, « Tout cocher » = checkAllSelection(sélection affichée), « Choix par défaut »
 *    = DEFAULT_SELECTION (D9) ;
 *  - rebase : `rebaseSelection` garde ce que l'utilisateur a changé et reprend l'état réel pour le
 *    reste (un module installé entre-temps par une autre fenêtre n'est pas coupé) ; la sélection
 *    AFFICHÉE est toujours le brouillon rebasé sur l'état réel du moment ;
 *  - cartes (`packCards`) : comptes, niveau réseau lu dans la liste du Market (packNetwork :
 *    `offline` avant `domains`), lignes « à cocher vous-même » ; résumé des changements
 *    (`packChangeSummary`, `packChangeLines`), toujours visible avant « Suivant » ;
 *  - application à dépendances injectées (`applyPackPlan`) : copies depuis le Market d'abord,
 *    un pack maison par appel d'installMany, un échec propre à un module n'arrête pas les autres,
 *    puis réactivations et désactivations dans les réglages. Jamais de désinstallation, jamais
 *    d'add-on (proposés à l'écran 4 seulement).
 *
 * `applyPacks()` — appelée par le bouton « Suivant » de l'écran 2 (pied de l'assistant, lot B),
 * qui attend sa fin avant de passer à l'écran suivant :
 *  - lit `packsDraft` dans useOnboarding ; sans brouillon, rend un refus ;
 *  - refuse sans rien changer (bilan avec `error` non nul) si une application est déjà en cours,
 *    sans `useMarket.canEdit`, si le Market est occupé ou si sa liste ne se relit pas ;
 *  - relit la liste du Market, rebase le brouillon sur l'état réel
 *    (initialPackSelection(packEnvFrom(useMarket.modules, settings.disabledModules))), puis
 *    applique le plan par écart (planPacks). Avec les choix par défaut sur un poste neuf : aucune
 *    copie et aucun changement de réglage ;
 *  - écrit par `useOnboarding.setState` : `applying` true pendant l'opération, puis
 *    `{ applying: false, lastApply }`, où `lastApply` CUMULE les applications réussies depuis
 *    l'ouverture de l'assistant (mergePacksApply : « Précédent » puis « Suivant » n'efface pas ce
 *    qui a été ajouté, un refus entre-temps non plus : il marque seulement le bilan de son
 *    `error` ; openPatch remet le bilan à null à chaque ouverture) ;
 *  - `packsDraft: null` si le plan a été appliqué (le brouillon est alors recalculé depuis l'état
 *    réel). Il reste en place après un refus, et après un ARRÊT en route qui laisse des modules
 *    manquants (packsMissed) : rebasé sur l'état réel, il reprend au « Suivant » suivant ce qui
 *    manque sans refaire ce qui a été copié. L'écran 2 le dit (packsStopNotice,
 *    `onboarding.packs.stoppedRetry`) et OnboardingDialog n'avance pas dans ce cas ;
 *  - rend le bilan de CETTE application ; ne change JAMAIS `step` (c'est l'appelant qui avance)
 *    et ne rejette jamais.
 * La relecture de la liste du Market fait sonder Python par le main (moduleMarket list →
 * readyPython) : c'est après « Commencer », jamais avant (décision n° 8).
 *
 * `packsCanContinue(input)` — « Suivant » actif sur l'écran 2 : liste lue (brouillon présent),
 * aucune application en cours, Market ni en relecture, ni en erreur, ni occupé.
 *
 * D26 : rien ici ne touche au mode réseau ni au profil d'organisation. Une copie de module est
 * locale (sans réseau) : elle reste possible en « 100 % local ».
 */
import { create } from 'zustand'
import { isNeverTriedLive } from '@shared/cosintModules'
import { marketText, type MarketErrorCode, type MarketLang, type MarketModuleItem } from '@shared/moduleMarket'
import {
  MODULE_PACKS,
  PACK_IDS,
  homePackOf,
  initialPackSelection,
  isOptInModule,
  isPackId,
  packById,
  packEnvFrom,
  packNetwork,
  packsOfSlug,
  planPacks,
  type NetworkSummary,
  type PackEnv,
  type PackId,
  type PackModuleState,
  type PackPlan,
  type PackSelection
} from '@shared/modulePacks'
import { moduleDisplayName } from '@shared/moduleNames'
import { getLocale, t, tn } from '@/i18n'
import { marketLang, type MarketPackRun } from '@/components/modules/market/marketUi'
import { useMarket, type MarketPackResult } from '@/store/market'
import { useOnboarding, type PacksApplyResult, type PacksDraft } from '@/store/onboarding'
import { useSettings } from '@/store/settings'
import { packsMissed } from './onboardingUi'

/** Ce que regarde « Suivant » de l'écran 2, pris dans useOnboarding et useMarket. */
export interface PacksContinueInput {
  /** useOnboarding : brouillon (null tant que la liste du Market n'est pas lue). */
  readonly packsDraft: PacksDraft | null
  /** useOnboarding : application en cours. */
  readonly applying: boolean
  /** useMarket : relecture de la liste en cours. */
  readonly loading: boolean
  /** useMarket : erreur de la dernière lecture de la liste. */
  readonly loadError: MarketErrorCode | null
  /** useMarket : opérations en cours (module, import, pack). */
  readonly busySlug: string | null
  readonly importing: boolean
  readonly packBusy: PackId | null
}

/** « Suivant » de l'écran 2 utilisable. */
export function packsCanContinue(input: PacksContinueInput): boolean {
  return (
    input.packsDraft !== null &&
    !input.applying &&
    !input.loading &&
    input.loadError === null &&
    input.busySlug === null &&
    !input.importing &&
    input.packBusy === null
  )
}

// ─────────────────────────────────────────────────────────────────────
// Chargement de la liste du Market
// ─────────────────────────────────────────────────────────────────────

/** État de l'écran 2 : liste en lecture, illisible (avec la raison), ou cartes affichables. */
export type PacksLoad = { status: 'loading' } | { status: 'error'; error: MarketErrorCode } | { status: 'ready' }

/**
 * État de l'écran 2 d'après le store du Market (jamais d'après la promesse de `refresh`, qui peut
 * rendre la main avant la relecture la plus récente).
 *  - `requested` : la relecture demandée à l'arrivée sur l'écran est partie ;
 *  - `hasDraft` : le brouillon existe (une relecture en arrière-plan ne masque pas les cartes).
 * Sans pont (aperçu web), `refresh` ne pose ni liste ni erreur : liste vide = 'market-unavailable'.
 */
export function packsLoadState(
  market: { readonly modules: readonly unknown[]; readonly loading: boolean; readonly loadError: MarketErrorCode | null },
  requested: boolean,
  hasDraft: boolean
): PacksLoad {
  if (!requested) return { status: 'loading' }
  if (market.loading && (!hasDraft || market.loadError !== null)) return { status: 'loading' }
  if (market.loadError !== null) return { status: 'error', error: market.loadError }
  if (market.modules.length === 0) return market.loading ? { status: 'loading' } : { status: 'error', error: 'market-unavailable' }
  return hasDraft ? { status: 'ready' } : { status: 'loading' }
}

// ─────────────────────────────────────────────────────────────────────
// Sélection : édition, rebase
// ─────────────────────────────────────────────────────────────────────

/** Les « à cocher vous-même » dans l'ordre de la table (packs, puis ordre de `optIn`). */
const OPT_IN_ORDER: readonly string[] = Object.freeze(MODULE_PACKS.flatMap((p) => p.optIn))

function isOptIn(slug: unknown): slug is string {
  return isOptInModule(slug)
}

/** Sélection propre : packs connus dans l'ordre de PACK_IDS, « à cocher » connus, sans doublon. */
export function normalizeSelection(selection: PackSelection): PackSelection {
  const packs = new Set<string>(selection.packs.filter(isPackId))
  const optIns = new Set<string>(selection.optIns.filter(isOptIn))
  return {
    packs: PACK_IDS.filter((id) => packs.has(id)),
    optIns: OPT_IN_ORDER.filter((slug) => optIns.has(slug))
  }
}

/** Même sélection, à l'ordre près. */
export function sameSelection(a: PackSelection, b: PackSelection): boolean {
  const x = normalizeSelection(a)
  const y = normalizeSelection(b)
  return (
    x.packs.length === y.packs.length &&
    x.packs.every((id, i) => y.packs[i] === id) &&
    x.optIns.length === y.optIns.length &&
    x.optIns.every((slug, i) => y.optIns[i] === slug)
  )
}

/** Pack qui propose ce « à cocher vous-même » (celui qui le liste dans `optIn`) ; null sinon. */
export function optInPackOf(slug: string): PackId | null {
  const found = MODULE_PACKS.find((p) => p.optIn.includes(slug))
  return found ? found.id : null
}

function stateIn(env: PackEnv, slug: string): PackModuleState | null {
  return Object.hasOwn(env.states, slug) ? env.states[slug] : null
}

function presentIn(env: PackEnv, slug: string): boolean {
  const state = stateIn(env, slug)
  return state === 'included' || state === 'installed'
}

function activeIn(env: PackEnv, slug: string): boolean {
  return presentIn(env, slug) && !env.disabled.includes(slug)
}

/**
 * Coche ou décoche un pack. Décoché : le pack ET tous ses « à cocher vous-même » (règle de
 * T-0016 : planPacks laisse un « à cocher » actif suivre sa propre case, c'est à l'assistant de
 * le décocher avec son pack). Coché : le pack, et ceux de ses « à cocher » que `baseline` (état
 * réel) montre actifs — sinon décocher puis recocher couperait sans le dire un module ajouté à la
 * main. Aucun autre « à cocher » n'est ajouté. Personnes n'est jamais coché par le code : seulement
 * par cette fonction, donc par l'utilisateur.
 */
export function setPackChecked(
  selection: PackSelection,
  id: PackId,
  checked: boolean,
  baseline: PackSelection
): PackSelection {
  const pack = isPackId(id) ? packById(id) : null
  if (pack === null) return normalizeSelection(selection)
  const packs = new Set<PackId>(selection.packs.filter(isPackId))
  const optIns = new Set<string>(selection.optIns)
  if (checked) {
    packs.add(pack.id)
    for (const slug of pack.optIn) if (baseline.optIns.includes(slug)) optIns.add(slug)
  } else {
    packs.delete(pack.id)
    for (const slug of pack.optIn) optIns.delete(slug)
  }
  return normalizeSelection({ packs: [...packs], optIns: [...optIns] })
}

/** Coche ou décoche un « à cocher vous-même » ; un autre slug est ignoré. */
export function setOptInChecked(selection: PackSelection, slug: string, checked: boolean): PackSelection {
  if (!isOptIn(slug)) return normalizeSelection(selection)
  const optIns = new Set<string>(selection.optIns)
  if (checked) optIns.add(slug)
  else optIns.delete(slug)
  return normalizeSelection({ packs: selection.packs, optIns: [...optIns] })
}

/**
 * Case d'un « à cocher vous-même » verrouillée : son pack n'est pas coché et le module n'est pas
 * actif. Cocher sa seule case n'installerait ni ne réactiverait rien (planPacks) : il faut cocher
 * le pack d'abord. Un « à cocher » actif suit sa propre case, même pack décoché.
 */
export function optInLocked(selection: PackSelection, slug: string, env: PackEnv): boolean {
  const home = optInPackOf(slug)
  return home !== null && !selection.packs.includes(home) && !activeIn(env, slug)
}

/**
 * Rebase : pour chaque pack et chaque « à cocher », la valeur de `edited` si l'utilisateur l'a
 * changée (elle diffère de `baseline`, l'état réel quand le brouillon a été fait), sinon celle de
 * `current` (l'état réel maintenant). Un module installé ou coupé entre-temps (autre fenêtre,
 * Market) n'est ni défait ni refait.
 */
export function rebaseSelection(baseline: PackSelection, edited: PackSelection, current: PackSelection): PackSelection {
  const pick = (inBaseline: boolean, inEdited: boolean, inCurrent: boolean): boolean =>
    inEdited !== inBaseline ? inEdited : inCurrent
  return {
    packs: PACK_IDS.filter((id) => pick(baseline.packs.includes(id), edited.packs.includes(id), current.packs.includes(id))),
    optIns: OPT_IN_ORDER.filter((slug) =>
      pick(baseline.optIns.includes(slug), edited.optIns.includes(slug), current.optIns.includes(slug))
    )
  }
}

/** Sélection affichée : le brouillon rebasé sur l'état réel du moment. */
export function shownSelection(draft: PacksDraft, current: PackSelection): PackSelection {
  return rebaseSelection(draft.baseline, draft.selection, current)
}

/**
 * Brouillon après une modification de l'utilisateur : `change` reçoit la sélection AFFICHÉE et
 * l'état réel ; le nouveau brouillon prend l'état réel pour base (la comparaison suivante part
 * de lui).
 */
export function editDraft(
  draft: PacksDraft,
  current: PackSelection,
  change: (shown: PackSelection, current: PackSelection) => PackSelection
): PacksDraft {
  const shown = shownSelection(draft, current)
  return { baseline: normalizeSelection(current), selection: normalizeSelection(change(shown, current)) }
}

// ─────────────────────────────────────────────────────────────────────
// Cartes et résumé
// ─────────────────────────────────────────────────────────────────────

/** Nom affiché d'un module, comme dans le Market (livré : table traduite ; sinon nom de l'index). */
export function packModuleName(slug: string, modules: readonly MarketModuleItem[], lang: MarketLang): string {
  const item = modules.find((m) => m.slug === slug)
  if (item === undefined) return moduleDisplayName(slug, lang)
  const catalogueName = marketText(item.name, lang) || slug
  return item.source === 'bundled' ? moduleDisplayName(slug, lang, catalogueName) : catalogueName
}

/** Ligne d'un « à cocher vous-même » sur la carte de son pack. */
export interface PackOptInRow {
  readonly slug: string
  readonly name: string
  /** Case cochée (jamais d'office ; toujours décochée si verrouillée). */
  readonly checked: boolean
  /** Pack décoché et module inactif : case désactivée, « Cochez d'abord… ». */
  readonly locked: boolean
  /** Déjà sur le poste (installé). */
  readonly installed: boolean
  /** « Jamais essayé en réel » (D12). */
  readonly neverTried: boolean
}

/** Carte d'un pack (ordre de PACK_IDS). */
export interface PackCardModel {
  readonly id: PackId
  readonly checked: boolean
  /** Modules du pack déjà sur le poste (livrés, ou installés depuis le Market). */
  readonly included: number
  /** Modules que la case ajouterait depuis le Market (copie locale, sans réseau). */
  readonly toAdd: number
  /** Niveau réseau, d'après la liste du Market (packNetwork). */
  readonly network: NetworkSummary
  /** « À cocher vous-même » présents dans la liste du Market (jamais un module personnel). */
  readonly optIns: readonly PackOptInRow[]
}

/**
 * Cartes des 8 packs pour la sélection affichée `selection`, l'état réel `env` et la liste du
 * Market `modules` (MarketModuleItem satisfait NetworkModule : `offline` lu avant `domains`).
 *  - `included` : bundled, alsoBundled et market présents, plus les « à cocher » cochés présents ;
 *  - `toAdd` : market encore disponibles, plus les « à cocher » cochés encore disponibles ;
 *  - `network` : packNetwork avec les « à cocher » cochés (Personnes sans le sien : niveau null).
 */
export function packCards(
  selection: PackSelection,
  env: PackEnv,
  modules: readonly MarketModuleItem[],
  lang: MarketLang
): PackCardModel[] {
  return MODULE_PACKS.map((pack): PackCardModel => {
    const optIns = pack.optIn
      .filter((slug) => {
        const state = stateIn(env, slug)
        return state !== null && state !== 'personal'
      })
      .map((slug): PackOptInRow => {
        const locked = optInLocked(selection, slug, env)
        return {
          slug,
          name: packModuleName(slug, modules, lang),
          checked: !locked && selection.optIns.includes(slug),
          locked,
          installed: presentIn(env, slug),
          neverTried: isNeverTriedLive(slug)
        }
      })
    const members = [...new Set([...pack.bundled, ...pack.alsoBundled, ...pack.market])]
    const checkedOptIns = optIns.filter((row) => row.checked)
    return {
      id: pack.id,
      checked: selection.packs.includes(pack.id),
      included: members.filter((slug) => presentIn(env, slug)).length + checkedOptIns.filter((r) => r.installed).length,
      toAdd:
        members.filter((slug) => stateIn(env, slug) === 'available').length +
        checkedOptIns.filter((r) => stateIn(env, r.slug) === 'available').length,
      network: packNetwork(pack.id, modules, checkedOptIns.map((r) => r.slug)),
      optIns
    }
  })
}

/** Ligne de niveau réseau d'une carte ; null s'il n'y a rien à dire. */
export function packNetworkLine(network: NetworkSummary): string | null {
  if (network.level === 'offline') return t('packs.network.offline')
  if (network.level === 'few') return tn('packs.network.someSites', network.count)
  if (network.level === 'many') return tn('packs.network.manySites', network.count)
  return null
}

/** « Contacte : a, b, c + n autres » (repliable) ; null si aucun hôte. */
export function packContactsLine(network: NetworkSummary): string | null {
  if (network.hosts.length === 0 && network.moreHosts === 0) return null
  const more = network.moreHosts > 0 ? tn('packs.network.moreHosts', network.moreHosts) : ''
  const list = [network.hosts.join(', '), more].filter((part) => part !== '').join(' ')
  return t('modules.addons.contacts', { list })
}

/** Comptes du résumé des changements. Un module copié puis réactivé compte une fois, en ajout. */
export interface PackChangeSummary {
  readonly install: number
  readonly enable: number
  readonly disable: number
}

export function packChangeSummary(plan: PackPlan): PackChangeSummary {
  return {
    install: plan.install.length,
    enable: plan.enable.filter((slug) => !plan.install.includes(slug)).length,
    disable: plan.disable.length
  }
}

/** Lignes du résumé, dans l'ordre : ajouts, réactivations, désactivations ; ou « Rien ne change ». */
export function packChangeLines(summary: PackChangeSummary): string[] {
  const lines: string[] = []
  if (summary.install > 0) lines.push(tn('onboarding.packs.toInstall', summary.install))
  if (summary.enable > 0) lines.push(tn('onboarding.packs.toEnable', summary.enable))
  if (summary.disable > 0) lines.push(tn('onboarding.packs.toDisable', summary.disable))
  return lines.length > 0 ? lines : [t('onboarding.packs.noChange')]
}

// ─────────────────────────────────────────────────────────────────────
// Application
// ─────────────────────────────────────────────────────────────────────

/** Un appel d'installMany : un pack maison, ses slugs dans l'ordre du plan. */
export interface InstallGroup {
  readonly pack: PackId
  readonly slugs: readonly string[]
}

/**
 * Copies groupées par pack maison (installMany exige un pack et pose `packBusy` : le Market, s'il
 * est ouvert, montre ce pack « en cours »). Groupes dans l'ordre de PACK_IDS, slugs dans l'ordre
 * du plan, chaque slug une fois. `orphans` : slugs sans pack (jamais avec la table actuelle).
 */
export function installGroups(install: readonly string[]): { groups: InstallGroup[]; orphans: string[] } {
  const byPack = new Map<PackId, string[]>()
  const orphans: string[] = []
  const seen = new Set<string>()
  for (const slug of install) {
    if (typeof slug !== 'string' || seen.has(slug)) continue
    seen.add(slug)
    const pack = homePackOf(slug) ?? packsOfSlug(slug)[0] ?? null
    if (pack === null) {
      orphans.push(slug)
      continue
    }
    const list = byPack.get(pack) ?? []
    list.push(slug)
    byPack.set(pack, list)
  }
  const groups = PACK_IDS.flatMap((pack) => {
    const slugs = byPack.get(pack)
    return slugs === undefined ? [] : [{ pack, slugs }]
  })
  return { groups, orphans }
}

/** Ce dont l'application a besoin (stores réels dans applyPacks, simulés dans les tests). */
export interface PacksApplyDeps {
  installMany(slugs: string[], pack: PackId): Promise<MarketPackResult>
  setModuleEnabled(slug: string, enabled: boolean): void
  canEdit(): boolean
}

/** Bilan d'un refus avant tout changement. */
function refused(error: MarketErrorCode): PacksApplyResult {
  return {
    error,
    packs: [],
    optIns: [],
    installed: [],
    failed: [],
    notAttempted: [],
    enabled: [],
    disabled: [],
    skipped: [],
    addons: [],
    stopped: false
  }
}

function safeCanEdit(deps: PacksApplyDeps): boolean {
  try {
    return deps.canEdit() === true
  } catch {
    return false
  }
}

/**
 * Applique `plan` (calculé pour `selection`) ; ne rejette jamais.
 *  1. Sans droits d'édition : refus 'cancelled', aucun appel.
 *  2. Copies, un pack maison par appel d'installMany. Un refus propre à un module n'arrête rien
 *     (installMany continue seul) ; un arrêt (`stopped` : autre opération, verrou, catalogue…)
 *     laisse les modules restants et les groupes suivants dans `notAttempted` (ils échoueraient
 *     tous). Un appel qui rejette compte comme une erreur disque ('io') et arrête les copies.
 *  3. Droits d'édition perdus entre-temps : les réglages ne sont pas touchés.
 *  4. Réactivations (`plan.enable`), sauf un module dont la copie a échoué (hors
 *     'already-installed') ou n'a pas été tentée ; puis désactivations (`plan.disable`).
 *  5. `addons` = plan.addons : proposés à l'écran 4, jamais installés ici.
 */
export async function applyPackPlan(
  selection: PackSelection,
  plan: PackPlan,
  deps: PacksApplyDeps
): Promise<PacksApplyResult> {
  if (!safeCanEdit(deps)) return refused('cancelled')
  const applied = normalizeSelection(selection)
  const installed: string[] = []
  const failed: { slug: string; error: MarketErrorCode }[] = []
  const notAttempted: string[] = []
  const enabled: string[] = []
  const disabled: string[] = []
  let stopped = false

  const { groups, orphans } = installGroups(plan.install)
  notAttempted.push(...orphans)
  for (const group of groups) {
    if (stopped || !safeCanEdit(deps)) {
      stopped = true
      notAttempted.push(...group.slugs)
      continue
    }
    let result: MarketPackResult
    try {
      result = await deps.installMany([...group.slugs], group.pack)
    } catch {
      result = { installed: [], failed: [{ slug: group.slugs[0], error: 'io' }], stopped: true }
    }
    const done = new Set<string>()
    for (const slug of Array.isArray(result?.installed) ? result.installed : []) {
      if (group.slugs.includes(slug) && !done.has(slug)) {
        done.add(slug)
        installed.push(slug)
      }
    }
    for (const entry of Array.isArray(result?.failed) ? result.failed : []) {
      if (entry && group.slugs.includes(entry.slug) && !done.has(entry.slug)) {
        done.add(entry.slug)
        failed.push({ slug: entry.slug, error: entry.error })
      }
    }
    // Arrêt, ou slugs que l'appel n'a pas traités : non tentés.
    for (const slug of group.slugs) if (!done.has(slug)) notAttempted.push(slug)
    if (result?.stopped === true) stopped = true
  }

  if (!safeCanEdit(deps)) {
    stopped = true
  } else {
    const blocked = new Set<string>([
      ...failed.filter((f) => f.error !== 'already-installed').map((f) => f.slug),
      ...notAttempted
    ])
    for (const slug of plan.enable) {
      if (blocked.has(slug)) continue
      try {
        deps.setModuleEnabled(slug, true)
        enabled.push(slug)
      } catch {
        // Réglage non écrit : le module reste tel quel, le bilan ne le compte pas.
      }
    }
    for (const slug of plan.disable) {
      try {
        deps.setModuleEnabled(slug, false)
        disabled.push(slug)
      } catch {
        // Idem.
      }
    }
  }

  return {
    error: null,
    packs: applied.packs,
    optIns: applied.optIns,
    installed,
    failed,
    notAttempted,
    enabled,
    disabled,
    skipped: [...plan.skipped],
    addons: [...plan.addons],
    stopped
  }
}

/** Arrêt en route avec des modules manquants : l'écran 2 garde le brouillon et le dit. */
function stoppedWithMissing(result: PacksApplyResult): boolean {
  return result.error === null && result.stopped && packsMissed(result) > 0
}

/**
 * Bilan de la session : `previous` (bilan déjà en place) complété par `next` (application qui
 * vient de finir, ou refus). openPatch remet le bilan à null à chaque ouverture.
 *  - `next` est un refus (rien n'a changé) : le bilan déjà en place est GARDÉ, marqué du refus
 *    (`error`, que l'écran 2 affiche) ; sans bilan en place, le refus tel quel. Un refus entre
 *    deux « Suivant » n'efface donc pas ce que la session a déjà ajouté.
 *  - `previous` marqué d'un refus garde ses listes : ce sont celles d'applications réelles (un
 *    refus seul a des listes vides). Il est complété comme ci-dessous.
 *  - `installed` : union ;
 *  - `enabled`, `disabled` : unions, moins ce que l'autre bilan défait (désactivé puis réactivé,
 *    ou l'inverse : rien n'a changé sur la session, le module ne figure dans aucune des deux) ;
 *  - `failed`, `notAttempted` : ceux de `next`, plus les anciens que `next` n'a ni copiés, ni
 *    retentés (un module n'apparaît qu'une fois ; les entrées de `next` viennent en dernier :
 *    la dernière est l'arrêt le plus récent, lu par packsStopNotice) ;
 *  - `packs`, `optIns`, `skipped`, `addons`, `stopped` : ceux de `next`.
 */
export function mergePacksApply(previous: PacksApplyResult | null, next: PacksApplyResult): PacksApplyResult {
  if (previous === null) return next
  if (next.error !== null) return { ...previous, error: next.error }
  const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])]
  const minus = (list: readonly string[], drop: readonly string[]): string[] => list.filter((slug) => !drop.includes(slug))
  const settled = new Set<string>([...next.installed, ...next.failed.map((f) => f.slug), ...next.notAttempted])
  const kept = new Set<string>()
  const failed = [
    ...previous.failed.filter((f) => {
      if (settled.has(f.slug) || kept.has(f.slug)) return false
      kept.add(f.slug)
      return true
    }),
    ...next.failed
  ]
  const failedSlugs = new Set(failed.map((f) => f.slug))
  return {
    ...next,
    installed: union(previous.installed, next.installed),
    failed,
    notAttempted: union(minus(previous.notAttempted, next.installed), next.notAttempted).filter(
      (slug) => !failedSlugs.has(slug)
    ),
    enabled: union(minus(previous.enabled, next.disabled), minus(next.enabled, previous.disabled)),
    disabled: union(minus(previous.disabled, next.enabled), minus(next.disabled, previous.enabled))
  }
}

/** Message d'arrêt de l'écran 2 : le module sur lequel la copie s'est arrêtée et pourquoi. */
export interface PacksStopNotice {
  readonly slug: string
  /** Nom affiché du module (packModuleName, langue de l'interface). */
  readonly name: string
  /** Raison (texte : marketErrorMessage). */
  readonly error: MarketErrorCode
}

/**
 * Après un arrêt en route qui laisse des modules manquants (bilan sans refus, `stopped`,
 * packsMissed > 0) : le dernier échec noté (hors « déjà installé »), qui est celui de l'arrêt.
 * Arrêt sans échec noté (droits perdus entre deux packs) : le premier module non tenté, raison
 * 'cancelled'. null dans tous les autres cas.
 */
export function packsStopNotice(
  apply: PacksApplyResult | null,
  modules: readonly MarketModuleItem[],
  lang: MarketLang
): PacksStopNotice | null {
  if (apply === null || !stoppedWithMissing(apply)) return null
  const stop = [...apply.failed].reverse().find((f) => f.error !== 'already-installed')
  const slug = stop?.slug ?? apply.notAttempted[0]
  if (slug === undefined) return null
  return { slug, name: packModuleName(slug, modules, lang), error: stop?.error ?? 'cancelled' }
}

/**
 * Copies prévues par l'application en cours (suivi « Installation 1 sur 3 : nom… » de l'écran 2,
 * avec marketPackProgress et `useMarket.busySlug`). Éphémère, propre à la fenêtre ; null hors
 * application.
 */
export const usePacksApplyRun = create<{ run: MarketPackRun | null }>(() => ({ run: null }))

/** Attente maximale d'une relecture de la liste du Market lancée ailleurs. */
const LIST_WAIT_MS = 60_000

/** La relecture la plus récente de la liste est finie (false : toujours en cours au bout du délai). */
function marketListSettled(): Promise<boolean> {
  if (!useMarket.getState().loading) return Promise.resolve(true)
  return new Promise((resolve) => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let unsubscribe: (() => void) | null = null
    const finish = (ok: boolean): void => {
      if (done) return
      done = true
      if (timer !== null) clearTimeout(timer)
      unsubscribe?.()
      resolve(ok)
    }
    unsubscribe = useMarket.subscribe((s) => {
      if (!s.loading) finish(true)
    })
    timer = setTimeout(() => finish(false), LIST_WAIT_MS)
    if (!useMarket.getState().loading) finish(true)
  })
}

function marketBusy(): boolean {
  const m = useMarket.getState()
  return m.busySlug !== null || m.importing || m.packBusy !== null
}

/** Relit, rebase, planifie et applique (voir applyPacks). */
async function applyDraft(draft: PacksDraft): Promise<PacksApplyResult> {
  await useMarket.getState().refresh()
  if (!(await marketListSettled())) return refused('busy')
  const market = useMarket.getState()
  if (!market.canEdit) return refused('cancelled')
  if (market.loadError !== null) return refused(market.loadError)
  if (market.modules.length === 0) return refused('market-unavailable')
  if (marketBusy()) return refused('busy')
  const env = packEnvFrom(market.modules, useSettings.getState().disabledModules)
  const selection = rebaseSelection(draft.baseline, draft.selection, initialPackSelection(env))
  const plan = planPacks(selection, env)
  if (plan.install.length > 0) {
    const lang = marketLang(getLocale())
    const first = installGroups(plan.install).groups[0]
    usePacksApplyRun.setState({
      run: {
        id: first ? first.pack : 'pseudo',
        slugs: [...plan.install],
        names: plan.install.map((slug) => packModuleName(slug, market.modules, lang))
      }
    })
  }
  return applyPackPlan(selection, plan, {
    installMany: (slugs, pack) => useMarket.getState().installMany(slugs, pack),
    setModuleEnabled: (slug, on) => useSettings.getState().setModuleEnabled(slug, on),
    canEdit: () => useMarket.getState().canEdit
  })
}

/** Applique le brouillon de l'écran 2 (voir l'en-tête). */
export async function applyPacks(): Promise<PacksApplyResult> {
  const state = useOnboarding.getState()
  // Une application en cours écrira son propre bilan : rien n'est écrit ici.
  if (state.applying) return refused('busy')
  const draft = state.packsDraft
  const refusal: MarketErrorCode | null =
    draft === null ? 'invalid-request' : !useMarket.getState().canEdit ? 'cancelled' : marketBusy() ? 'busy' : null
  if (draft === null || refusal !== null) {
    const result = refused(refusal ?? 'invalid-request')
    // Le bilan de la session est gardé, marqué du refus (mergePacksApply).
    useOnboarding.setState((s) => ({ lastApply: mergePacksApply(s.lastApply, result) }))
    return result
  }
  // Posé avant tout await : un second clic sur « Suivant » est refusé.
  useOnboarding.setState({ applying: true })
  let result: PacksApplyResult
  try {
    result = await applyDraft(draft)
  } catch {
    result = refused('io')
  }
  usePacksApplyRun.setState({ run: null })
  // Le brouillon courant (peut-être recréé par une réouverture de l'assistant) est gardé après un
  // refus. Après un arrêt qui laisse des modules manquants, il est gardé aussi (celui qui vient
  // d'être appliqué s'il a été remis à null entre-temps) : « Suivant » reprend le reste. Après
  // une application complète, il est recalculé depuis l'état réel. Le bilan cumule la session.
  useOnboarding.setState((s) => ({
    applying: false,
    lastApply: mergePacksApply(s.lastApply, result),
    packsDraft: result.error !== null ? s.packsDraft : stoppedWithMissing(result) ? (s.packsDraft ?? draft) : null
  }))
  return result
}
