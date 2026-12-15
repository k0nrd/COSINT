// Bout en bout RÉEL : CLI Python cosint lancée par les helpers du processus
// principal (runCli), sortie analysée par le contrat partagé, puis convertie
// en entités/liens du tableau par moduleResultsToGraph.
//
// Ignoré par défaut : il faut un interpréteur où cosint est installé
// (pip install -e "cosint[dev]"). Les tests « hors ligne » et « liste les modules »
// n'ont besoin d'aucun réseau (ce sont eux que la CI rend bloquants, filtre
// -t "liste les modules|hors ligne") ; la recherche mastodon.social exige le réseau.
//   COSINT_E2E_PYTHON=<chemin python.exe du venv> npx vitest run tests/modulesE2E.test.ts
// (COSINT_E2E_SUMMARY=<fichier.json> écrit en plus un résumé du graphe obtenu.)
import { describe, it, expect } from 'vitest'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { minimalEnv, runCli } from '../src/main/cosintCli'
import {
  MODULE_LIMITS,
  buildListArgv,
  buildLookupArgv,
  parseLookupReport,
  parseModuleList,
  validateLookupRequest
} from '../src/shared/cosintModules'
import { moduleResultsToGraph } from '../src/renderer/src/lib/moduleResults'
import { makeEntityNode } from '../src/renderer/src/sync/boardOps'

const python = process.env['COSINT_E2E_PYTHON'] ?? ''
const enabled = python !== '' && existsSync(python)
const cosintRoot = resolve(__dirname, '..', 'cosint')
const bundledDir = join(cosintRoot, 'modules')

function cliOptions(tempDir: string) {
  return {
    cwd: cosintRoot,
    env: minimalEnv(process.env, { PYTHONPATH: cosintRoot, PYTHONPYCACHEPREFIX: join(tempDir, 'pycache') }),
    timeoutMs: MODULE_LIMITS.runTimeoutMs,
    maxStdoutBytes: MODULE_LIMITS.maxStdoutBytes
  }
}

describe.skipIf(!enabled)('modules : bout en bout avec la vraie CLI Python', () => {
  it('liste les modules des deux dossiers (embarqué + utilisateur)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'cosint-e2e-'))
    try {
      const userDir = join(tempDir, 'cosint-modules')
      mkdirSync(userDir)
      const res = await runCli(python, [], ['-m', 'cli.cosint', ...buildListArgv([bundledDir, userDir])], cliOptions(tempDir))
      expect(res.spawnError).toBeNull()
      expect(res.code).toBe(0)
      const modules = parseModuleList(res.stdout, { bundled: bundledDir, user: userDir })
      const mastodon = modules.find((m) => m.slug === 'mastodon_profile')
      expect(mastodon).toBeDefined()
      expect(mastodon?.state).toBe('declared')
      expect(mastodon?.origin).toBe('bundled')
      expect(mastodon?.targets).toContain('username')
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 60_000)

  it('hors ligne : une copie utilisateur d’un module embarqué est refusée (R002) et le refus reste visible', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'cosint-e2e-'))
    try {
      const userDir = join(tempDir, 'cosint-modules')
      mkdirSync(userDir)
      cpSync(join(bundledDir, 'phone_parse'), join(userDir, 'phone_parse'), { recursive: true })
      // Dossier utilisateur listé EN PREMIER : l'ordre ne doit rien changer.
      const res = await runCli(python, [], ['-m', 'cli.cosint', ...buildListArgv([userDir, bundledDir])], cliOptions(tempDir))
      expect(res.code).toBe(0)
      const raw = JSON.parse(res.stdout) as { modules: Array<{ slug: string; state: string }> }
      // Le moteur liste les deux : l'embarqué admis et la copie refusée.
      expect(raw.modules.filter((m) => m.slug === 'phone_parse').map((m) => m.state).sort()).toEqual(['declared', 'refused'])
      const modules = parseModuleList(res.stdout, { bundled: bundledDir, user: userDir })
      const phone = modules.filter((m) => m.slug === 'phone_parse')
      expect(phone).toHaveLength(1)
      expect(phone[0]).toMatchObject({ origin: 'bundled', state: 'declared', duplicateSlug: true })
      expect(phone[0].duplicateIssues?.map((issue) => issue.code)).toEqual(['R002'])
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 60_000)

  it('hors ligne : recherche phone_parse (aucun réseau) puis construit le graphe', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'cosint-e2e-'))
    try {
      const req = validateLookupRequest({ target: '+33 1 42 68 53 00', kind: 'phone', modules: ['phone_parse'] })
      expect(req).not.toBeNull()
      const outFile = join(tempDir, 'report.json')
      const argv = buildLookupArgv(req!, { outFile, modulesDirs: [bundledDir], timeoutS: 60 })
      const res = await runCli(python, [], ['-m', 'cli.cosint', ...argv], cliOptions(tempDir))
      expect(res.spawnError).toBeNull()
      expect(res.timedOut).toBe(false)
      expect(res.code).toBe(0)
      const text = readFileSync(outFile, 'utf8')
      // Contrat moteur ↔ pont : le rapport FINAL n'a pas de clé `partial`, chaque issue
      // porte le compteur `truncated` (0 ici), que le pont n'expose que s'il est > 0.
      const raw = JSON.parse(text) as { partial?: unknown; outcomes: Array<{ slug: string; truncated?: unknown }> }
      expect('partial' in raw).toBe(false)
      expect(raw.outcomes.find((o) => o.slug === 'phone_parse')?.truncated).toBe(0)
      const report = parseLookupReport(text)
      expect(report).not.toBeNull()
      expect(report!.partial).toBeUndefined()
      expect(report!.truncatedFindings).toBeUndefined()
      const outcome = report!.outcomes.find((o) => o.slug === 'phone_parse')
      expect(outcome).toBeDefined()
      expect(outcome!.status).toBe('ok')
      expect(outcome!.truncated).toBeUndefined()
      expect(outcome!.findings.some((f) => f.field === 'phone' && f.value === '+33142685300')).toBe(true)

      const seed = makeEntityNode({ entityType: 'phone_number', x: 0, y: 0, title: '+33 1 42 68 53 00' }, 'testeur')
      const plan = moduleResultsToGraph(seed, report!, [seed], 'testeur', { moduleNames: { phone_parse: 'Téléphone' } })
      expect(plan.nodes.length + plan.seedFields.length).toBeGreaterThan(0)
      const ids = new Set([seed.id, ...plan.nodes.map((n) => n.id)])
      for (const e of plan.edges) {
        expect(ids.has(e.source)).toBe(true)
        expect(ids.has(e.target)).toBe(true)
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 120_000)

  it('recherche « gargron » sur mastodon_profile puis construit le graphe', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'cosint-e2e-'))
    try {
      const req = validateLookupRequest({ target: 'gargron', kind: 'username', modules: ['mastodon_profile'] })
      expect(req).not.toBeNull()
      const outFile = join(tempDir, 'report.json')
      const argv = buildLookupArgv(req!, { outFile, modulesDirs: [bundledDir], timeoutS: 60 })
      const progress: string[] = []
      const res = await runCli(python, [], ['-m', 'cli.cosint', ...argv], {
        ...cliOptions(tempDir),
        onStderrLine: (line) => progress.push(line)
      })
      expect(res.spawnError).toBeNull()
      expect(res.timedOut).toBe(false)
      expect(existsSync(outFile)).toBe(true)
      const report = parseLookupReport(readFileSync(outFile, 'utf8'))
      expect(report).not.toBeNull()
      expect(report!.target).toEqual({ kind: 'username', value: 'gargron' })
      const outcome = report!.outcomes.find((o) => o.slug === 'mastodon_profile')
      expect(outcome).toBeDefined()
      expect(outcome!.status).toBe('ok')
      expect(outcome!.findings.length).toBeGreaterThan(0)

      const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'gargron' }, 'testeur')
      const plan = moduleResultsToGraph(seed, report!, [seed], 'testeur', {
        moduleNames: { mastodon_profile: 'Mastodon' }
      })
      expect(plan.nodes.length).toBeGreaterThan(0)
      expect(plan.edges.length).toBeGreaterThan(0)
      const ids = new Set([seed.id, ...plan.nodes.map((n) => n.id)])
      for (const e of plan.edges) {
        expect(ids.has(e.source)).toBe(true)
        expect(ids.has(e.target)).toBe(true)
      }
      // Aucune entité ne duplique la graine.
      expect(plan.nodes.some((n) => n.id === seed.id)).toBe(false)
      const summary = {
        status: outcome!.status,
        findings: outcome!.findings.map((f) => `${f.field}=${f.value.slice(0, 60)}`),
        nodes: plan.nodes.map((n) => `${n.entityType ?? n.kind}:${n.title ?? ''}`),
        edges: plan.edges.length,
        skipped: plan.skipped,
        progress: progress.slice(-3)
      }
      const summaryFile = process.env['COSINT_E2E_SUMMARY']
      if (summaryFile) writeFileSync(summaryFile, JSON.stringify(summary, null, 2))
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 120_000)
})
