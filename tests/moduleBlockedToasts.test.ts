/**
 * T-0037 (décision du propriétaire, 09/12) — un module bloqué par le site (quota « trop de
 * requêtes », captcha, Cloudflare…) n'affiche plus « Aucun résultat pour … » à côté de son
 * message « bloqué… ». On ne sait pas s'il y avait des résultats : seul le blocage est dit.
 *
 * Trois étages :
 *  - describeOutcomes compte `blocked` (distinct de `empty`) ;
 *  - summarizeModuleRun marque `quiet` le message « Aucun résultat » quand un module est bloqué ;
 *  - bout en bout (useModuleRuns.applyReport, vrai document, vrais toasts), en fr, en et pl.
 *
 * Rapports INVENTÉS (aucun vrai site, aucune requête).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getEdgesMap, getNodesMap } from '@/sync/model'
import { createGraph, makeEntityNode } from '@/sync/boardOps'
import { moduleRunsInternals, type ModuleRunInternal, type ModuleRunsOwner } from '@/flow/useModuleRuns'
import { describeOutcomes } from '@/components/modules/moduleUi'
import { addonById } from '@shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '@shared/addonParsers'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'
import { summarizeModuleRun } from '@/lib/moduleResults'
import type { LookupReport, ModuleFinding, ModuleKind, ModuleOutcome } from '@shared/cosintModules'
import type { BoardNodeData } from '@/types'
import { useModules } from '@/store/modules'
import { useToasts } from '@/store/toasts'
import { setLocale, t, tn } from '@/i18n'

type Locale = 'fr' | 'en' | 'pl'
const LOCALES: Locale[] = ['fr', 'en', 'pl']
const AT = '2026-12-09T10:00:00Z'
const TARGET = 'alice'

beforeEach(() => setLocale('fr'))
afterEach(() => {
  setLocale('fr')
  useModules.setState({ modules: [] })
  useToasts.setState({ toasts: [] })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function finding(slug: string, field: string, value: string, url = ''): ModuleFinding {
  return { site: slug, url, field, value, confidence: 0.7, source: `${slug}@1.0.0`, fetchedAt: AT }
}

function outcome(slug: string, extra: Partial<ModuleOutcome> = {}): ModuleOutcome {
  return {
    slug,
    version: '1.0.0',
    status: 'ok',
    durationS: 1,
    error: null,
    blockedReason: null,
    findings: [],
    ...extra
  }
}

function report(...outcomes: ModuleOutcome[]): LookupReport {
  const total = outcomes.reduce((sum, o) => sum + o.findings.length, 0)
  return { target: { kind: 'username', value: TARGET }, runId: 'run-t37', durationS: 1, totalFindings: total, outcomes }
}

const NAMES = { dns_records: 'DNS', phone_complaints_us: 'Plaintes téléphone', username_sites: 'Pseudo' }

// ——— describeOutcomes : `blocked` ≠ `empty` ———

describe('describeOutcomes — modules bloqués comptés à part', () => {
  it('quota « degraded » (rate_limit) sans résultat : bloqué, plus « sans résultat »', () => {
    const result = describeOutcomes(
      report(outcome('dns_records', { status: 'degraded', error: 'rate_limit' })),
      NAMES
    )
    expect(result.blocked).toBe(1)
    expect(result.empty).toBe(0)
    expect(result.problems).toHaveLength(1)
  })

  it('statut « blocked » (toute raison) sans résultat : bloqué, jamais « sans résultat »', () => {
    for (const reason of ['rate_limit', 'captcha', 'cloudflare', 'robots_disallow', 'wall_403', 'login_required', null]) {
      const result = describeOutcomes(
        report(outcome('phone_complaints_us', { status: 'blocked', blockedReason: reason })),
        NAMES
      )
      expect(result.blocked, String(reason)).toBe(1)
      expect(result.empty, String(reason)).toBe(0)
    }
  })

  it('quota « degraded » qui a gardé des résultats : ni bloqué ni vide (résultat partiel)', () => {
    const result = describeOutcomes(
      report(
        outcome('dns_records', {
          status: 'degraded',
          error: 'rate_limit',
          findings: [finding('dns_records', 'dns_record', 'A 1.2.3.4')]
        })
      ),
      NAMES
    )
    expect(result.blocked).toBe(0)
    expect(result.empty).toBe(0)
  })

  it('un module qui répond « vide » reste vide ; « degraded » sans quota aussi', () => {
    const result = describeOutcomes(
      report(
        outcome('dns_records', { status: 'empty' }),
        outcome('username_sites', { status: 'degraded', error: 'timeout' }),
        outcome('phone_complaints_us', { status: 'error', error: 'boom' })
      ),
      NAMES
    )
    // empty + degraded (autre erreur) = 2 vides ; l'erreur n'est ni vide ni bloquée.
    expect(result.empty).toBe(2)
    expect(result.blocked).toBe(0)
  })

  it('mélange : un bloqué, un vide, un annulé → blocked 1, empty 1', () => {
    const result = describeOutcomes(
      report(
        outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'rate_limit' }),
        outcome('dns_records', { status: 'empty' }),
        outcome('username_sites', { status: 'cancelled' })
      ),
      NAMES
    )
    expect(result.blocked).toBe(1)
    expect(result.empty).toBe(1)
  })
})

// ——— summarizeModuleRun : `quiet` ———

describe('summarizeModuleRun — « Aucun résultat » silencieux si un module est bloqué', () => {
  const nothing = { nodes: [], seedFields: [], linkedExisting: 0, alreadyPresent: 0, skipped: 0, capped: 0, maxNodes: 60 }

  it('rien du tout + un module bloqué : le message existe mais est marqué quiet', () => {
    setLocale('fr')
    const summary = summarizeModuleRun(nothing, TARGET, 0, 1)
    expect(summary.message).toBe('Aucun résultat pour « alice ».')
    expect(summary.quiet).toBe(true)
  })

  it('aucun module bloqué : inchangé, pas de champ quiet', () => {
    setLocale('fr')
    for (const summary of [summarizeModuleRun(nothing, TARGET), summarizeModuleRun(nothing, TARGET, 2, 0)]) {
      expect(summary.message).toBe('Aucun résultat pour « alice ».')
      expect(Object.hasOwn(summary, 'quiet')).toBe(false)
    }
  })

  it('« rien de nouveau » (tout est déjà sur le tableau) reste vrai avec un module bloqué', () => {
    setLocale('fr')
    const summary = summarizeModuleRun({ ...nothing, alreadyPresent: 2 }, TARGET, 0, 1)
    expect(summary.message).toBe('Rien de nouveau pour « alice » : tout est déjà sur le tableau.')
    expect(Object.hasOwn(summary, 'quiet')).toBe(false)
    const listed = summarizeModuleRun({ ...nothing, listedKnown: 3 }, TARGET, 0, 1)
    expect(Object.hasOwn(listed, 'quiet')).toBe(false)
  })

  it('des lignes non conservées d’une liste : le message porte une information, jamais quiet', () => {
    setLocale('fr')
    const summary = summarizeModuleRun({ ...nothing, lists: [{ added: 0, dropped: 5 }] }, TARGET, 0, 1)
    expect(summary.message).toContain('Aucun résultat')
    expect(summary.message.length).toBeGreaterThan('Aucun résultat pour « alice ».'.length)
    expect(Object.hasOwn(summary, 'quiet')).toBe(false)
  })

  it('des résultats ajoutés : succès, jamais quiet (même avec un module bloqué)', () => {
    setLocale('fr')
    const added = [{}, {}] as unknown as typeof nothing.nodes
    const summary = summarizeModuleRun({ ...nothing, nodes: added }, TARGET, 0, 1)
    expect(summary.kind).toBe('success')
    expect(Object.hasOwn(summary, 'quiet')).toBe(false)
    expect(summary.message).not.toContain('sans résultat')
  })
})

// ——— Bout en bout : applyReport ———

function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], {
    trackedOrigins: new Set([localOrigin]),
    captureTimeout: 10_000
  })
  return { doc, localOrigin, undo, boardId: 'board-t37' } as unknown as BoardHandle
}
const owner = (handle: BoardHandle): ModuleRunsOwner => ({
  options: { current: { handle, author: 'bob', canEdit: true, getNodes: () => [], getEdges: () => [], onResults: () => {} } },
  setRuns: () => {}
})
const runOf = (seedId: string, slugs: string[], kind: ModuleKind, target: string): ModuleRunInternal => ({
  key: `k-${slugs.join('+')}`,
  runId: null,
  seedId,
  target,
  kind,
  slugs,
  names: slugs,
  state: 'queued',
  addon: null,
  progress: null,
  cancelled: false,
  addonEntry: null,
  fromFile: false
})

/** Joue un rapport sur un vrai document (applyReport) et rend les toasts poussés. `target` = cible du lancement. */
function play(slugs: string[], lookup: LookupReport, target = TARGET): Array<{ kind: string; message: string }> {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) })
  const handle = makeHandle()
  const seed: BoardNodeData = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: TARGET }, 'bob')
  createGraph(handle, [seed], [])
  handle.undo.clear()
  useToasts.setState({ toasts: [] })
  moduleRunsInternals.applyReport(owner(handle), runOf(seed.id, slugs, 'username', target), lookup)
  return useToasts.getState().toasts.map((toast) => ({ kind: toast.kind, message: toast.message }))
}

describe('bout en bout (applyReport) — un blocage n’est jamais suivi de « Aucun résultat »', () => {
  it('quota « trop de requêtes » (degraded) : une seule erreur « bloqué », pas « Aucun résultat »', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const toasts = play(['dns_records'], report(outcome('dns_records', { status: 'degraded', error: 'rate_limit' })))
      expect(toasts, locale).toHaveLength(1)
      expect(toasts[0].kind, locale).toBe('error')
      expect(toasts[0].message, locale).toContain(t('modules.blocked.rate_limit'))
      expect(toasts.map((toast) => toast.message), locale).not.toContain(t('modules.run.nothing', { target: TARGET }))
    }
  })

  it('statut « blocked » (quota rendu par le module, ex. phone_complaints_us) : même chose', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const toasts = play(
        ['phone_complaints_us'],
        report(outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'rate_limit' }))
      )
      expect(toasts, locale).toHaveLength(1)
      expect(toasts[0].kind, locale).toBe('error')
      expect(toasts[0].message, locale).toContain(t('modules.blocked.rate_limit'))
    }
  })

  it('captcha : même chose (tout blocage, pas seulement le quota)', () => {
    setLocale('fr')
    const toasts = play(['phone_complaints_us'], report(outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'captcha' })))
    expect(toasts).toHaveLength(1)
    expect(toasts[0].kind).toBe('error')
  })

  it('un module bloqué et un autre qui répond sans résultat : seul le blocage est dit', () => {
    setLocale('fr')
    const toasts = play(
      ['phone_complaints_us', 'dns_records'],
      report(
        outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'rate_limit' }),
        outcome('dns_records', { status: 'empty' })
      )
    )
    expect(toasts).toHaveLength(1)
    expect(toasts[0].kind).toBe('error')
    expect(toasts[0].message).toContain('bloqué par le site')
  })

  it('sans blocage, un module vide dit toujours « Aucun résultat » (inchangé)', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const toasts = play(['dns_records'], report(outcome('dns_records', { status: 'empty' })))
      expect(toasts, locale).toEqual([{ kind: 'info', message: t('modules.run.nothing', { target: TARGET }) }])
    }
  })

  const found = (): ModuleOutcome =>
    outcome('username_sites', {
      findings: [
        finding('username_sites', 'profile_url', 'https://site1.example/alice', 'https://site1.example/alice'),
        finding('username_sites', 'site_category', 'social', 'https://site1.example/alice')
      ]
    })

  it('quota « degraded » sans résultat à côté d’un module qui en a : plus de « N module(s) sans résultat » (le vrai changement)', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const toasts = play(
        ['username_sites', 'dns_records'],
        report(found(), outcome('dns_records', { status: 'degraded', error: 'rate_limit' }))
      )
      expect(toasts[0].kind, locale).toBe('success')
      expect(toasts[0].message, locale).not.toContain(t('modules.run.empty', { count: 1 }))
      // Le quota est dit, lui, comme un blocage.
      expect(toasts.some((toast) => toast.kind === 'error' && toast.message.includes(t('modules.blocked.rate_limit'))), locale).toBe(true)
    }
  })

  it('témoin : un module qui répond vide à côté d’un module qui a des résultats garde « N module(s) sans résultat »', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const toasts = play(['username_sites', 'dns_records'], report(found(), outcome('dns_records', { status: 'empty' })))
      expect(toasts[0].kind, locale).toBe('success')
      expect(toasts[0].message, locale).toContain(t('modules.run.empty', { count: 1 }))
    }
  })

  it('plus de 3 problèmes, « bloqué… » parmi les 3 premiers (donc affiché) : « Aucun résultat » absent', () => {
    setLocale('fr')
    const toasts = play(
      ['m1', 'm2', 'm3', 'm4'],
      report(
        outcome('m1', { status: 'blocked', blockedReason: 'rate_limit' }),
        outcome('m2', { status: 'error', error: 'boom' }),
        outcome('m3', { status: 'error', error: 'boom' }),
        outcome('m4', { status: 'error', error: 'boom' })
      )
    )
    const errors = toasts.filter((toast) => toast.kind === 'error')
    expect(errors).toHaveLength(3)
    expect(errors[0].message).toContain('bloqué par le site')
    expect(toasts.map((toast) => toast.message)).not.toContain(t('modules.run.nothing', { target: TARGET }))
  })

  it('plus de 3 problèmes : le « bloqué… » pourrait être coupé, « Aucun résultat » reste affiché (jamais sans retour)', () => {
    setLocale('fr')
    const slugs = ['m1', 'm2', 'm3', 'm4']
    const toasts = play(
      slugs,
      report(
        outcome('m1', { status: 'error', error: 'boom' }),
        outcome('m2', { status: 'error', error: 'boom' }),
        outcome('m3', { status: 'error', error: 'boom' }),
        outcome('m4', { status: 'blocked', blockedReason: 'rate_limit' })
      )
    )
    expect(toasts.filter((toast) => toast.kind === 'error')).toHaveLength(3)
    expect(toasts.map((toast) => toast.message)).toContain(t('modules.run.nothing', { target: TARGET }))
  })

  it('3 problèmes ou moins, dont un blocage : « bloqué… » affiché, « Aucun résultat » absent', () => {
    setLocale('fr')
    const toasts = play(
      ['m1', 'm2', 'm3'],
      report(
        outcome('m1', { status: 'error', error: 'boom' }),
        outcome('m2', { status: 'error', error: 'boom' }),
        outcome('m3', { status: 'blocked', blockedReason: 'rate_limit' })
      )
    )
    expect(toasts.filter((toast) => toast.kind === 'error')).toHaveLength(3)
    expect(toasts.some((toast) => toast.message.includes('bloqué par le site'))).toBe(true)
    expect(toasts.map((toast) => toast.message)).not.toContain(t('modules.run.nothing', { target: TARGET }))
  })

  it('un module bloqué et un autre qui a des résultats : succès, sans « sans résultat » ni « Aucun résultat »', () => {
    setLocale('fr')
    const found = outcome('username_sites', {
      findings: [
        finding('username_sites', 'profile_url', 'https://site1.example/alice', 'https://site1.example/alice'),
        finding('username_sites', 'site_category', 'social', 'https://site1.example/alice')
      ]
    })
    const toasts = play(
      ['username_sites', 'phone_complaints_us'],
      report(found, outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'rate_limit' }))
    )
    expect(toasts[0].kind).toBe('success')
    expect(toasts.some((toast) => toast.kind === 'error' && toast.message.includes('bloqué par le site'))).toBe(true)
    for (const toast of toasts) {
      expect(toast.message).not.toContain('sans résultat')
      expect(toast.message).not.toContain('Aucun résultat')
    }
  })
})

// ——— T-0037, limite 1 : le message « bloqué… » redit la cible ———

describe('describeOutcomes — la cible est redite dans « bloqué… »', () => {
  const blockedReport = (): LookupReport =>
    report(outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'rate_limit' }))

  it('clé neuve modules.outcome.blockedFor : mêmes paramètres {name} {reason} {target} en fr, en et pl', () => {
    const params = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort()
    for (const dict of [fr, en, pl] as Array<Record<string, string>>) {
      expect(params(dict['modules.outcome.blockedFor'])).toEqual(['{name}', '{reason}', '{target}'])
      // L'ancienne clé reste pour un appel sans cible.
      expect(params(dict['modules.outcome.blocked'])).toEqual(['{name}', '{reason}'])
    }
    expect(fr['modules.outcome.blockedFor']).toBe('{name} : bloqué par le site ({reason}) pour « {target} »')
    expect(en['modules.outcome.blockedFor']).toBe('{name}: blocked by the site ({reason}) for “{target}”')
    expect(pl['modules.outcome.blockedFor']).toBe('{name}: zablokowane przez stronę ({reason}) dla „{target}”')
  })

  it('statut « blocked » avec cible : le message nomme la cible, dans les trois langues', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const { problems } = describeOutcomes(blockedReport(), NAMES, 'alice')
      expect(problems, locale).toEqual([
        t('modules.outcome.blockedFor', { name: NAMES.phone_complaints_us, reason: t('modules.blocked.rate_limit'), target: 'alice' })
      ])
      expect(problems[0], locale).toContain('alice')
    }
    setLocale('fr')
    expect(describeOutcomes(blockedReport(), NAMES, 'alice').problems[0]).toBe(
      'Plaintes téléphone : bloqué par le site (trop de requêtes, réessayez plus tard) pour « alice »'
    )
  })

  it('quota « degraded » sans résultat (moteur) : nomme la cible aussi', () => {
    setLocale('fr')
    const { problems } = describeOutcomes(
      report(outcome('dns_records', { status: 'degraded', error: 'rate_limit' })),
      NAMES,
      'example.org'
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('bloqué par le site')
    expect(problems[0]).toContain('« example.org »')
  })

  it('sans cible (omise, vide ou blanche) : le texte d’avant, sans « pour … »', () => {
    setLocale('fr')
    const before = t('modules.outcome.blocked', { name: NAMES.phone_complaints_us, reason: t('modules.blocked.rate_limit') })
    for (const target of [undefined, '', '   ']) {
      expect(describeOutcomes(blockedReport(), NAMES, target).problems, String(target)).toEqual([before])
    }
  })

  it('la cible est rognée (espaces) et reprise telle quelle (pas de balisage, pas d’interprétation)', () => {
    setLocale('fr')
    const target = '  a.b+c@exemple.org  '
    expect(describeOutcomes(blockedReport(), NAMES, target).problems[0]).toContain('« a.b+c@exemple.org »')
    // (La cible est le DERNIER paramètre remplacé par t() : ses accolades ne sont pas réinterprétées.)
    const weird = '{name} {reason} <b>x</b> {target}'
    const problem = describeOutcomes(blockedReport(), NAMES, weird).problems[0]
    expect(problem.endsWith(`pour « ${weird} »`)).toBe(true)
  })

  it('cible avec des motifs spéciaux de remplacement ($$, $&, $\', $`) : reprise telle quelle, aussi par t()', () => {
    setLocale('fr')
    for (const target of ['money$$', 'a$&b', "x$'y", 'p$`q', '$1 $<n>', 'plain']) {
      const problem = describeOutcomes(blockedReport(), NAMES, target).problems[0]
      expect(problem.endsWith(`pour « ${target} »`), target).toBe(true)
      // Même garantie pour le message « Aucun résultat » (t() commun à tous les textes).
      expect(t('modules.run.nothing', { target }), target).toBe(`Aucun résultat pour « ${target} ».`)
    }
  })

  it('firstBlockedProblem : position du premier « bloqué… » compté ; null sinon (ou bloqué mais avec des résultats)', () => {
    setLocale('fr')
    const names = NAMES
    expect(describeOutcomes(report(outcome('dns_records', { status: 'empty' })), names).firstBlockedProblem).toBeNull()
    expect(describeOutcomes(blockedReport(), names).firstBlockedProblem).toBe(0)
    const second = describeOutcomes(
      report(
        outcome('dns_records', { status: 'error', error: 'boom' }),
        outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'rate_limit' }),
        outcome('username_sites', { status: 'degraded', error: 'rate_limit' })
      ),
      names
    )
    expect(second.firstBlockedProblem).toBe(1)
    expect(second.blocked).toBe(2)
    // « bloqué » AVEC des résultats : le message existe mais ce module n'est pas compté dans `blocked`.
    const withFindings = describeOutcomes(
      report(
        outcome('phone_complaints_us', {
          status: 'blocked',
          blockedReason: 'rate_limit',
          findings: [finding('phone_complaints_us', 'dns_record', 'x')]
        })
      ),
      names
    )
    expect(withFindings.problems).toHaveLength(1)
    expect(withFindings.blocked).toBe(0)
    expect(withFindings.firstBlockedProblem).toBeNull()
  })

  it('les autres problèmes ne changent pas : erreur, partiel, « degraded » ordinaire, résultat partiel avec quota', () => {
    setLocale('fr')
    const withTarget = describeOutcomes(
      report(
        outcome('dns_records', { status: 'error', error: 'boom' }),
        outcome('username_sites', { status: 'degraded', error: 'timeout' }),
        outcome('phone_complaints_us', {
          status: 'degraded',
          error: 'rate_limit',
          findings: [finding('phone_complaints_us', 'dns_record', 'x')]
        })
      ),
      NAMES,
      'alice'
    )
    const without = describeOutcomes(
      report(
        outcome('dns_records', { status: 'error', error: 'boom' }),
        outcome('username_sites', { status: 'degraded', error: 'timeout' }),
        outcome('phone_complaints_us', {
          status: 'degraded',
          error: 'rate_limit',
          findings: [finding('phone_complaints_us', 'dns_record', 'x')]
        })
      ),
      NAMES
    )
    expect(withTarget.problems).toEqual(without.problems)
    expect(withTarget.problems).toHaveLength(3)
    for (const problem of withTarget.problems) expect(problem).not.toContain('alice')
  })

  it('bout en bout : le toast « bloqué… » nomme la cible du lancement (fr, en, pl), sans « Aucun résultat »', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const toasts = play(
        ['phone_complaints_us'],
        report(outcome('phone_complaints_us', { status: 'blocked', blockedReason: 'rate_limit' })),
        'alice'
      )
      expect(toasts, locale).toHaveLength(1)
      expect(toasts[0].kind, locale).toBe('error')
      expect(toasts[0].message, locale).toBe(
        t('modules.outcome.blockedFor', { name: 'phone_complaints_us', reason: t('modules.blocked.rate_limit'), target: 'alice' })
      )
    }
  })

  it('plusieurs lancements : chaque « bloqué… » nomme SA cible (plus d’ambiguïté entre deux pseudos)', () => {
    setLocale('fr')
    const first = play(['dns_records'], report(outcome('dns_records', { status: 'blocked', blockedReason: 'rate_limit' })), 'alice')
    const second = play(['dns_records'], report(outcome('dns_records', { status: 'blocked', blockedReason: 'rate_limit' })), 'bob')
    expect(first[0].message).toContain('« alice »')
    expect(first[0].message).not.toContain('bob')
    expect(second[0].message).toContain('« bob »')
    expect(second[0].message).not.toContain('alice')
  })
})

// ——— T-0037, limite 2 : Holehe, majorité de sites « trop de requêtes » sans résultat ———

describe('Holehe — majorité de sites limités sans résultat : « bloqué », pas « Aucun résultat »', () => {
  const holehe = addonById('holehe')!
  const EMAIL = 'alice@exemple.org'
  const ctx = { target: EMAIL, kind: 'email' as const, slug: holehe.slug, version: holehe.version, maxFindings: holehe.maxFindings }
  const holeheReport = (stdout: string, exitOk = true): LookupReport => {
    const result = runAddonParser(holehe, { files: [], stdout, stderr: '', exitCode: exitOk ? 0 : 1 }, ctx)
    const built = buildAddonReport(holehe, {
      runId: 'run-holehe', target: EMAIL, kind: 'email', durationS: 4, exitOk, fetchedAt: AT, result
    })
    if (!built) throw new Error('rapport refusé')
    return built
  }
  const summary = (checked: number, limited: number): string =>
    `COSINT-HOLEHE-SUMMARY {"checked":${checked},"used":0,"rate_limited":${limited}}`

  it('describeOutcomes : 9 limités sur 10, sans résultat → blocked 1, empty 0, une seule erreur nommant la cible', () => {
    setLocale('fr')
    const result = describeOutcomes(holeheReport(summary(10, 9)), { addon_holehe: 'Holehe' }, EMAIL)
    expect(result.blocked).toBe(1)
    expect(result.empty).toBe(0)
    expect(result.problems).toEqual([
      `Holehe : bloqué par le site (${t('modules.blocked.rate_limit')}) pour « ${EMAIL} »`
    ])
  })

  it('bout en bout (fr, en, pl) : une seule erreur « bloqué… », jamais « Aucun résultat »', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const toasts = play(['addon_holehe'], holeheReport(summary(10, 9)), EMAIL)
      expect(toasts, locale).toHaveLength(1)
      expect(toasts[0].kind, locale).toBe('error')
      expect(toasts[0].message, locale).toBe(
        t('modules.outcome.blockedFor', { name: 'Holehe', reason: t('modules.blocked.rate_limit'), target: EMAIL })
      )
    }
  })

  it('code de sortie inattendu : même chose', () => {
    setLocale('fr')
    const toasts = play(['addon_holehe'], holeheReport(summary(10, 9), false), EMAIL)
    expect(toasts).toHaveLength(1)
    expect(toasts[0].message).toContain('bloqué par le site')
  })

  it('moins de la moitié limités et rien trouvé : « Aucun résultat » comme avant (aucun blocage)', () => {
    for (const limited of [0, 3, 5]) {
      setLocale('fr')
      const toasts = play(['addon_holehe'], holeheReport(summary(10, limited)), EMAIL)
      expect(toasts, String(limited)).toEqual([{ kind: 'info', message: t('modules.run.nothing', { target: EMAIL }) }])
    }
  })

  it('usage normal (76 limités sur 117, 65 %) et rien trouvé : « résultat partiel » + « Aucun résultat », jamais « bloqué »', () => {
    // Seuil fixé par le propriétaire le 10/12 : « bloqué » seulement à partir de 90 % de sites limités.
    for (const locale of LOCALES) {
      setLocale(locale)
      const lookup = holeheReport(summary(117, 76))
      expect(lookup.outcomes[0].status, locale).toBe('degraded')
      const { blocked, empty } = describeOutcomes(lookup, { addon_holehe: 'Holehe' }, EMAIL)
      expect(blocked, locale).toBe(0)
      expect(empty, locale).toBe(1)
      const messages = play(['addon_holehe'], lookup, EMAIL).map((toast) => toast.message)
      // T-0039 (D-E1-7) : le message dit combien de sites étaient limités (« 76 sites sur 117 »).
      expect(messages, locale).toContain(tn('modules.outcome.partialLimited', 76, { name: 'Holehe', checked: 117 }))
      expect(messages, locale).not.toContain(t('modules.outcome.degraded', { name: 'Holehe' }))
      expect(messages, locale).toContain(t('modules.run.nothing', { target: EMAIL }))
      expect(messages.join('\n'), locale).not.toContain(t('modules.blocked.rate_limit'))
    }
  })

  it('majorité limitée MAIS un site trouvé : résultat partiel (pas bloqué), « Aucun résultat » absent', () => {
    setLocale('fr')
    const found = `COSINT-HOLEHE ${JSON.stringify({ name: 'ok', domain: 'ok.com', exists: true, rateLimit: false })}`
    const lookup = holeheReport(`${found}\n${summary(10, 9)}`)
    expect(lookup.outcomes[0].status).toBe('degraded')
    const { blocked, empty } = describeOutcomes(lookup, { addon_holehe: 'Holehe' }, EMAIL)
    expect(blocked).toBe(0)
    expect(empty).toBe(0)
    const toasts = play(['addon_holehe'], lookup, EMAIL)
    expect(toasts.map((toast) => toast.message)).not.toContain(t('modules.run.nothing', { target: EMAIL }))
  })
})
