/**
 * v2.0 — Contre-vérification des résultats de Sherlock dans le processus principal
 * (src/main/addons.ts, seconde étape de executeRun) : second passage restreint aux
 * sites « trouvé », pseudonyme impossible, étape annoncée, annulation / délai / échec
 * (les résultats du premier passage sont livrés « non vérifiés »), réglage désactivé,
 * mode « 100 % local », une seule exécution à la fois, aucun dialogue de plus.
 *
 * electron est remplacé et runCli simulé : AUCUN processus ni réseau réel. Le premier
 * passage écrit la sortie RÉELLE de Sherlock 0.16.2 (fixture torvalds.csv).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'

type Cli = (exe: string, pre: string[], argv: string[], opts: RunCliOptions) => Promise<RunCliResult>

const h = vi.hoisted(() => ({
  cli: null as Cli | null,
  dialogs: [] as string[]
}))

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '9.9.9', quit: () => undefined },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showMessageBox: async (a: unknown, b?: unknown) => {
      h.dialogs.push(String(((b ?? a) as { title?: string }).title))
      return { response: 0, checkboxChecked: true }
    }
  },
  ipcMain: { handle: () => undefined },
  net: { fetch: async () => new Response('', { status: 500 }) }
}))

vi.mock('../src/main/cosintCli', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/cosintCli')>()
  return { ...real, runCli: (exe: string, pre: string[], argv: string[], opts: RunCliOptions) => (h.cli as Cli)(exe, pre, argv, opts) }
})

import { installAddon, runAddonFromLookup, runAddonText, setAddonConsent, setupAddons } from '../src/main/addons'
import type { LookupReport, ModuleEvent } from '../src/shared/cosintModules'
import { isImpossibleUsername } from '../src/shared/addons/counterCheck'
import { pythonExecutableInVenv } from '../src/main/cosintCli'

const FIRST_CSV = readFileSync(join(__dirname, 'fixtures', 'addons', 'sherlock', 'torvalds.csv'), 'utf8')
const HEAD = 'username,name,url_main,url_user,exists,http_status,response_time_s\n'

const ok = (extra: Partial<RunCliResult> = {}): RunCliResult => ({
  code: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  cancelled: false,
  overflow: false,
  spawnError: null,
  ...extra
})

const state = { userData: '', network: true }
const runs = new Map<string, AbortController>()
const events: ModuleEvent[] = []
const sender = {
  isDestroyed: () => false,
  send: (_channel: string, payload: ModuleEvent) => events.push(payload),
  once: () => undefined,
  removeListener: () => undefined
} as unknown as Electron.WebContents

interface Call {
  argv: string[]
  cwd: string
  hasProgress: boolean
  timeoutMs: number | undefined
}

/** Installation factice (venv, pip, contrôle de version). */
const fakeInstall: Cli = async (_exe, _pre, argv) => {
  if (argv.includes('venv')) {
    const py = pythonExecutableInVenv(argv[argv.indexOf('venv') + 1], process.platform)
    mkdirSync(dirname(py), { recursive: true })
    writeFileSync(py, '')
    return ok()
  }
  if (argv.some((a) => a.includes('importlib.metadata'))) return ok({ stdout: '0.16.2\n' })
  return ok()
}

/** Sites et pseudonyme d'un second passage, lus dans son argv. */
function secondPassOf(argv: string[]): { sites: string[]; username: string } {
  return {
    sites: argv.filter((a) => a.startsWith('--site=')).map((a) => a.slice('--site='.length)),
    username: argv[argv.length - 1]
  }
}

/**
 * Sherlock factice : premier passage = sortie réelle ; second passage = `second`, qui
 * reçoit les sites et le pseudonyme impossible et rend le CSV (ou un résultat runCli).
 */
function fakeSherlock(
  calls: Call[],
  second: (sites: string[], username: string, opts: RunCliOptions) => string | RunCliResult | Promise<string | RunCliResult>
): Cli {
  return async (_exe, _pre, argv, opts) => {
    calls.push({ argv, cwd: opts.cwd, hasProgress: opts.onStdoutLine !== undefined, timeoutMs: opts.timeoutMs })
    if (argv.includes('--print-found')) {
      writeFileSync(join(opts.cwd, 'torvalds.csv'), FIRST_CSV)
      return ok()
    }
    const { sites, username } = secondPassOf(argv)
    const out = await second(sites, username, opts)
    if (typeof out !== 'string') return out
    writeFileSync(join(opts.cwd, `${username}.csv`), out)
    return ok()
  }
}

/** Second passage honnête : tout « introuvable » (404), sauf les sites de `broken`. */
function answer(sites: string[], username: string, broken: string[] = []): string {
  return (
    HEAD +
    sites
      .map((site) =>
        broken.includes(site)
          ? `${username},${site},https://x/,https://x/${username},Claimed,200,0.1`
          : `${username},${site},https://x/,https://x/${username},Available,404,0.1`
      )
      .join('\n')
  )
}

function waitEvent(runId: string, ms = 5000): Promise<ModuleEvent> {
  const t0 = Date.now()
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      const ev = events.find((e) => e.runId === runId && (e.type === 'done' || e.type === 'error'))
      if (ev) {
        clearInterval(iv)
        resolve(ev)
      } else if (Date.now() - t0 > ms) {
        clearInterval(iv)
        reject(new Error('timeout'))
      }
    }, 5)
  })
}

async function waitFor(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('waitFor timeout')
    await new Promise((r) => setTimeout(r, 5))
  }
}

async function runSherlock(extra: Record<string, unknown> = {}): Promise<{ runId: string; report: LookupReport }> {
  const started = await runAddonText(sender, { id: 'sherlock', kind: 'username', target: 'torvalds', lang: 'fr', ...extra })
  expect(started).toHaveProperty('runId')
  const runId = (started as { runId: string }).runId
  const ev = await waitEvent(runId)
  expect(ev.type).toBe('done')
  return { runId, report: (ev as Extract<ModuleEvent, { type: 'done' }>).report }
}

const statuses = (report: LookupReport): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const f of report.outcomes[0].findings) out[String(f.verification)] = (out[String(f.verification)] ?? 0) + 1
  return out
}

beforeAll(() => {
  setupAddons({
    getUserData: () => state.userData,
    getLocksDir: () => join(__dirname, '..', 'addons', 'locks'),
    isNetworkAllowed: () => state.network,
    isQuitting: () => false,
    runs,
    maxConcurrentRuns: 4,
    findSystemPython: async () => ({ ok: true, exe: 'python-systeme', args: [], version: '3.14.0' })
  })
})

beforeEach(async () => {
  state.userData = mkdtempSync(join(tmpdir(), 'cosint-addons-check-'))
  state.network = true
  events.length = 0
  h.cli = fakeInstall
  expect(await installAddon(sender, 'sherlock', 'fr')).toMatchObject({ ok: true })
  // Le consentement vient d'être donné (un dialogue, à l'installation).
  h.dialogs.length = 0
})

afterEach(() => {
  rmSync(state.userData, { recursive: true, force: true })
})

describe('contre-vérification — second passage', () => {
  it('relance l’outil sur les seuls sites « trouvé », avec un pseudonyme impossible ; verdicts et confiances', async () => {
    const calls: Call[] = []
    h.cli = fakeSherlock(calls, (sites, username) => answer(sites, username, ['9GAG', 'Chess']))
    const { runId, report } = await runSherlock()

    expect(calls).toHaveLength(2)
    const [first, second] = calls
    const { sites, username } = secondPassOf(second.argv)
    // 25 « trouvé » − 3 pages d'erreur (404 au premier passage, non revérifiées).
    expect(sites).toHaveLength(22)
    expect(sites).not.toContain('Dribbble')
    expect(isImpossibleUsername(username)).toBe(true)
    expect(second.argv.slice(0, 8)).toEqual(['--local', '--print-all', '--no-color', '--timeout', '15', '--csv', '--folderoutput', second.cwd])
    expect(second.argv.at(-2)).toBe('--')
    expect(second.argv).not.toContain('torvalds')
    // Dossier de sortie distinct, dans le même dossier de travail ; délai propre ; sortie non relayée.
    expect(basename(second.cwd)).toBe('check')
    expect(dirname(second.cwd)).toBe(dirname(first.cwd))
    expect(second.timeoutMs).toBe(120_000)
    expect(first.hasProgress).toBe(true)
    expect(second.hasProgress).toBe(false)

    const outcome = report.outcomes[0]
    expect(outcome.verification).toEqual({ state: 'done', confirmed: 20, doubtful: 5, unchecked: 0 })
    const by = (site: string) => outcome.findings.find((f) => f.site === site)!
    expect(by('7Cups')).toMatchObject({ verification: 'confirmed', confidence: 0.8 })
    expect(by('9GAG')).toMatchObject({ verification: 'doubtful', confidence: 0.1 })
    expect(by('Dribbble')).toMatchObject({ verification: 'doubtful', confidence: 0.1 })
    // Le pseudonyme impossible n'est jamais un résultat.
    expect(JSON.stringify(report)).not.toContain(username)

    // Étape annoncée UNE fois, avant le rapport, sous le même runId.
    const mine = events.filter((e) => e.runId === runId)
    const stage = mine.filter((e) => e.type === 'stage')
    expect(stage).toEqual([{ runId, type: 'stage', stage: 'verify', count: 22 }])
    expect(mine.indexOf(stage[0])).toBeLessThan(mine.findIndex((e) => e.type === 'done'))
    // Aucun dialogue de plus (ni consentement, ni confirmation) ; dossier de travail supprimé.
    expect(h.dialogs).toEqual([])
    await waitFor(() => !existsSync(dirname(first.cwd)))
    expect(runs.size).toBe(0)
  })

  it('site injoignable, bloqué ou absent du second rapport : « non vérifié », confiance inchangée', async () => {
    h.cli = fakeSherlock([], (sites, username) =>
      HEAD +
      sites
        .filter((site) => site !== 'Chess')
        .map((site) => {
          if (site === '7Cups') return `${username},${site},https://x/,,WAF,,`
          if (site === '9GAG') return `${username},${site},https://x/,https://x/u,Available,429,0.1`
          return `${username},${site},https://x/,https://x/u,Available,404,0.1`
        })
        .join('\n')
    )
    const { report } = await runSherlock()
    const by = (site: string) => report.outcomes[0].findings.find((f) => f.site === site)!
    for (const site of ['7Cups', '9GAG', 'Chess']) expect(by(site)).toMatchObject({ verification: 'unchecked', confidence: 0.5 })
    expect(report.outcomes[0].verification).toEqual({ state: 'done', confirmed: 19, doubtful: 3, unchecked: 3 })
  })

  it('pendant la contre-vérification, aucune autre exécution d’add-on (une à la fois)', async () => {
    let release: (() => void) | null = null
    h.cli = fakeSherlock([], async (sites, username) => {
      await new Promise<void>((resolve) => (release = resolve))
      return answer(sites, username)
    })
    const started = (await runAddonText(sender, { id: 'sherlock', kind: 'username', target: 'torvalds', lang: 'fr' })) as { runId: string }
    await waitFor(() => release !== null)
    expect(runs.has(started.runId)).toBe(true)
    expect(await runAddonText(sender, { id: 'sherlock', kind: 'username', target: 'autre', lang: 'fr' })).toEqual({ error: 'busy' })
    ;(release as unknown as () => void)()
    expect((await waitEvent(started.runId)).type).toBe('done')
  })
})

describe('contre-vérification — annulation, délai, échec, réglage', () => {
  it('annulée pendant le second passage : rapport du premier passage livré, « non vérifié »', async () => {
    let inSecond = false
    h.cli = fakeSherlock(
      [],
      (_sites, _username, opts) =>
        new Promise<RunCliResult>((resolve) => {
          inSecond = true
          opts.signal?.addEventListener('abort', () => resolve(ok({ code: null, cancelled: true })), { once: true })
        })
    )
    const started = (await runAddonText(sender, { id: 'sherlock', kind: 'username', target: 'torvalds', lang: 'fr' })) as { runId: string }
    await waitFor(() => inSecond)
    // modules:cancel → même contrôleur que l'exécution.
    runs.get(started.runId)?.abort()
    const ev = await waitEvent(started.runId)
    expect(ev.type).toBe('done')
    const report = (ev as Extract<ModuleEvent, { type: 'done' }>).report
    expect(report.outcomes[0].findings).toHaveLength(25)
    expect(report.outcomes[0].verification).toEqual({ state: 'cancelled', confirmed: 0, doubtful: 3, unchecked: 22 })
    expect(statuses(report)).toEqual({ unchecked: 22, doubtful: 3 })
    expect(runs.size).toBe(0)
  })

  it('annulée pendant le PREMIER passage : comme avant, erreur « cancelled » et aucun second passage', async () => {
    const calls: Call[] = []
    h.cli = async (_e, _p, argv, opts) => {
      calls.push({ argv, cwd: opts.cwd, hasProgress: true, timeoutMs: opts.timeoutMs })
      return new Promise<RunCliResult>((resolve) =>
        opts.signal?.addEventListener('abort', () => resolve(ok({ code: null, cancelled: true })), { once: true })
      )
    }
    const started = (await runAddonText(sender, { id: 'sherlock', kind: 'username', target: 'torvalds', lang: 'fr' })) as { runId: string }
    await waitFor(() => calls.length === 1)
    runs.get(started.runId)?.abort()
    expect(await waitEvent(started.runId)).toMatchObject({ type: 'error', code: 'cancelled' })
    expect(calls).toHaveLength(1)
  })

  it('hors délai, lancement impossible, rapport absent ou illisible : résultats livrés « non vérifiés »', async () => {
    const cases: Array<[string | RunCliResult, string]> = [
      [ok({ code: null, timedOut: true }), 'timeout'],
      [ok({ code: null, spawnError: 'ENOENT' }), 'failed'],
      [ok({ code: null, overflow: true }), 'failed'],
      [ok({ code: 1 }), 'failed'], // l'outil n'a écrit aucun CSV
      ['pas,un,rapport\n1,2,3', 'failed']
    ]
    for (const [second, expected] of cases) {
      events.length = 0
      h.cli = fakeSherlock([], () => second)
      const { report } = await runSherlock()
      expect(report.outcomes[0].status).toBe('ok')
      expect(report.outcomes[0].findings).toHaveLength(25)
      expect(report.outcomes[0].verification).toEqual({ state: expected, confirmed: 0, doubtful: 3, unchecked: 22 })
    }
  })

  it('réglage désactivé (verify: false) : UN seul passage, aucune étape ; le signal gratuit du code HTTP reste appliqué', async () => {
    const calls: Call[] = []
    h.cli = fakeSherlock(calls, (sites, username) => answer(sites, username))
    const { runId, report } = await runSherlock({ verify: false })
    expect(calls).toHaveLength(1)
    expect(events.some((e) => e.runId === runId && e.type === 'stage')).toBe(false)
    expect(report.outcomes[0].verification).toEqual({ state: 'off', confirmed: 0, doubtful: 3, unchecked: 22 })
  })

  it('canal modules:lookup (sans réglage transmis) : jamais de second passage', async () => {
    const calls: Call[] = []
    h.cli = fakeSherlock(calls, (sites, username) => answer(sites, username))
    const started = (await runAddonFromLookup(sender, { target: 'torvalds', kind: 'username', modules: ['addon_sherlock'] })) as {
      runId: string
    }
    expect((await waitEvent(started.runId)).type).toBe('done')
    expect(calls).toHaveLength(1)
  })

  it('« 100 % local » activé entre les deux passages : aucun second passage, résultats livrés', async () => {
    const calls: Call[] = []
    h.cli = async (exe, pre, argv, opts) => {
      const res = await fakeSherlock(calls, (sites, username) => answer(sites, username))(exe, pre, argv, opts)
      // Le réseau est coupé pendant le premier passage.
      state.network = false
      return res
    }
    const { runId, report } = await runSherlock()
    expect(calls).toHaveLength(1)
    expect(events.some((e) => e.runId === runId && e.type === 'stage')).toBe(false)
    expect(report.outcomes[0].verification?.state).toBe('cancelled')
    expect(report.outcomes[0].findings).toHaveLength(25)
  })

  it('consentement retiré pendant le premier passage : aucun second processus, résultats livrés « non vérifiés »', async () => {
    const calls: Call[] = []
    h.cli = async (exe, pre, argv, opts) => {
      const res = await fakeSherlock(calls, (sites, username) => answer(sites, username))(exe, pre, argv, opts)
      // La case de consentement est décochée dans le Market pendant le premier passage.
      if (argv.includes('--print-found')) await setAddonConsent(sender, 'sherlock', false, 'fr')
      return res
    }
    const { runId, report } = await runSherlock()
    expect(calls).toHaveLength(1)
    expect(events.some((e) => e.runId === runId && e.type === 'stage')).toBe(false)
    expect(report.outcomes[0].verification).toEqual({ state: 'cancelled', confirmed: 0, doubtful: 3, unchecked: 22 })
    expect(report.outcomes[0].findings).toHaveLength(25)
    expect(h.dialogs).toEqual([])
  })

  it('second passage bloqué (« Claimed » en 429 / 503 / 404) : « non vérifié », jamais « douteux »', async () => {
    h.cli = fakeSherlock([], (sites, username) =>
      HEAD +
      sites
        .map((site) => {
          const code = site === '7Cups' ? 'Claimed,429' : site === '9GAG' ? 'Claimed,503' : site === 'Chess' ? 'Claimed,404' : 'Available,404'
          return `${username},${site},https://x/,https://x/u,${code},0.1`
        })
        .join('\n')
    )
    const { report } = await runSherlock()
    const by = (site: string) => report.outcomes[0].findings.find((f) => f.site === site)!
    for (const site of ['7Cups', '9GAG', 'Chess']) expect(by(site)).toMatchObject({ verification: 'unchecked', confidence: 0.5 })
    expect(report.outcomes[0].verification).toEqual({ state: 'done', confirmed: 19, doubtful: 3, unchecked: 3 })
  })

  it('aucun résultat au premier passage : pas de second passage', async () => {
    const calls: Call[] = []
    h.cli = async (_e, _p, argv, opts) => {
      calls.push({ argv, cwd: opts.cwd, hasProgress: true, timeoutMs: opts.timeoutMs })
      writeFileSync(join(opts.cwd, 'torvalds.csv'), HEAD)
      return ok()
    }
    const { report } = await runSherlock()
    expect(calls).toHaveLength(1)
    expect(report.outcomes[0]).toMatchObject({ status: 'empty', findings: [] })
    expect(report.outcomes[0]).not.toHaveProperty('verification')
  })
})
