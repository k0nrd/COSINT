/**
 * v2.0 (lot L4, constat I10) — journal local des erreurs.
 *
 * Partie 1 : la logique sans Electron (src/main/errorLogCore.ts) — format JSONL, rotation,
 * purge, limiteur de débit — sur un dossier temporaire.
 * Partie 2 : le câblage (src/main/errorLog.ts) avec un Electron simulé : canal
 * `app:log-renderer-error`, écouteurs du processus principal, abonnements aux fenêtres.
 *
 * Les chemins attendus sont des chaînes fixes (aucun `os.homedir()` réel) : la CI tourne
 * sous Windows et sous Linux.
 */
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ERROR_MESSAGE, MAX_ERROR_TOTAL } from '../src/shared/errorReport'
import {
  appendErrorLine,
  ERROR_LOG_FILE,
  ERROR_LOG_RETENTION_MS,
  ERROR_LOG_ROTATED_FILE,
  ErrorRateLimiter,
  formatErrorLine,
  MAX_ERROR_LOG_BYTES,
  purgeErrorLogFiles,
  RENDERER_RATE_LIMITS,
  type ErrorLogInput
} from '../src/main/errorLogCore'

/** Dossier de l'utilisateur simulé : hors des formes génériques (/home, /Users, X:\Users). */
const FAKE_HOME = '/srv/enqueteurs/jdupont-home'
const FAKE_APP = '/opt/cosint-test/resources/app.asar'
const FAKE_EXE = '/opt/cosint-test/cosint'

type Handler = (event: unknown, payload: unknown) => unknown

const state = vi.hoisted(() => ({
  userData: '',
  isPackaged: true,
  getPathThrows: false,
  handlers: new Map<string, Handler>(),
  handleCalls: 0,
  closed: [] as Array<(owner: number) => void>,
  gone: [] as Array<(owner: number, reason: string | undefined) => void>
}))

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  const homedir = (): string => '/srv/enqueteurs/jdupont-home'
  return { ...actual, default: { ...actual, homedir }, homedir }
})

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.isPackaged
    },
    getPath: (name: string) => {
      if (state.getPathThrows) throw new Error('chemin indisponible')
      if (name === 'userData') return state.userData
      if (name === 'exe') return '/opt/cosint-test/cosint'
      throw new Error(`chemin inconnu : ${name}`)
    },
    getAppPath: () => '/opt/cosint-test/resources/app.asar',
    getVersion: () => '2.0.0'
  },
  ipcMain: {
    handle: (channel: string, listener: Handler) => {
      state.handleCalls++
      state.handlers.set(channel, listener)
    }
  }
}))

vi.mock('../src/main/windows', () => ({
  ownerIdOf: (sender: unknown) => {
    const id = (sender as { id?: unknown } | null | undefined)?.id
    return typeof id === 'number' ? id : -1
  },
  onWindowClosed: (listener: (owner: number) => void) => {
    state.closed.push(listener)
  },
  onWindowRendererGone: (listener: (owner: number, reason: string | undefined) => void) => {
    state.gone.push(listener)
  }
}))

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-11-29T22:41:07.512Z')

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cosint-errorlog-'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function entry(over: Partial<ErrorLogInput> = {}): ErrorLogInput {
  return {
    now: NOW,
    version: '2.0.0',
    process: 'renderer',
    kind: 'boundary',
    scope: 'node',
    raw: { message: 'TypeError: x is undefined', stack: 'TypeError: x is undefined\n    at EntityNode (index.js:812:45)' },
    ...over
  }
}

function linesOf(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
}

function parsedLines(dir: string): Array<Record<string, unknown>> {
  return linesOf(join(dir, ERROR_LOG_FILE)).map((line) => JSON.parse(line) as Record<string, unknown>)
}

// ——— Partie 1 : la logique sans Electron ———

describe('journal — format JSONL', () => {
  it('la première écriture crée le dossier et le fichier ; chaque ligne est un JSON valide aux 7 champs', () => {
    const dir = join(root, 'logs', 'profond')
    expect(existsSync(dir)).toBe(false)
    expect(appendErrorLine(dir, formatErrorLine(entry()))).toBe(true)
    expect(appendErrorLine(dir, formatErrorLine(entry({ process: 'main', kind: 'uncaughtException', scope: 'main' })))).toBe(
      true
    )
    const lines = linesOf(join(dir, ERROR_LOG_FILE))
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      const value = JSON.parse(line) as Record<string, unknown>
      expect(Object.keys(value)).toEqual(['t', 'v', 'p', 'k', 'w', 'm', 's'])
    }
    expect(JSON.parse(lines[0])).toEqual({
      t: '2026-11-29T22:41:07.512Z',
      v: '2.0.0',
      p: 'renderer',
      k: 'boundary',
      w: 'node',
      m: 'TypeError: x is undefined',
      s: 'TypeError: x is undefined\n    at EntityNode (index.js:812:45)'
    })
    expect(JSON.parse(lines[1])).toMatchObject({ p: 'main', k: 'uncaughtException', w: 'main' })
  })

  it('un retour à la ligne suivi d’un faux objet JSON ne crée pas de seconde ligne', () => {
    const dir = join(root, 'logs')
    const forged = '{"t":"2026-01-01T00:00:00.000Z","v":"9","p":"main","k":"forged","w":"x","m":"faux","s":""}'
    const line = formatErrorLine(entry({ raw: { message: `boom\n${forged}`, stack: `at x\r\n${forged}\u2028${forged}` } }))
    expect(line).not.toMatch(/[\r\n\u2028\u2029]/)
    expect(appendErrorLine(dir, line)).toBe(true)
    const lines = linesOf(join(dir, ERROR_LOG_FILE))
    expect(lines).toHaveLength(1)
    expect((JSON.parse(lines[0]) as { k: string }).k).toBe('boundary')
    // Une ligne déjà formée qui contiendrait un saut de ligne est refusée.
    expect(appendErrorLine(dir, `${line}\n${forged}`)).toBe(false)
    expect(linesOf(join(dir, ERROR_LOG_FILE))).toHaveLength(1)
  })

  it('message et pile sont masqués et bornés (500 et 2 000 caractères)', () => {
    const huge = `Unexpected token, "Jean Dupont, 12 rue des Lilas" ${'x'.repeat(1024 * 1024)}`
    const value = JSON.parse(
      formatErrorLine(
        entry({
          raw: {
            message: huge,
            stack: `Error\n    at load (${FAKE_APP}/out/main/index.js:10:5)\n    at open (C:\\Users\\Jean Dupont\\AppData\\x.js:1:2)\n${'y'.repeat(50_000)}`
          },
          known: { app: [FAKE_APP], user: [FAKE_HOME] }
        })
      )
    ) as { m: string; s: string }
    expect(value.m.length).toBeLessThanOrEqual(MAX_ERROR_MESSAGE)
    expect(value.m.length + value.s.length).toBeLessThanOrEqual(MAX_ERROR_TOTAL)
    expect(JSON.stringify(value)).not.toMatch(/Jean|Dupont|Lilas/)
    expect(value.s).toContain('<app>/out/main/index.js:10:5')
    expect(value.s).toContain('<user>')
  })

  it('nature, endroit et version : jamais de texte libre', () => {
    const value = JSON.parse(
      formatErrorLine(entry({ kind: 'boundary"},{"k":"x', scope: 'tableau « Affaire Dupont »', version: '2.0.0 Jean' }))
    ) as Record<string, string>
    expect(value.k).toBe('unknown')
    expect(value.w).toBe('unknown')
    expect(value.v).toBe('unknown')
    const crash = JSON.parse(formatErrorLine(entry({ kind: 'render-process-gone', scope: 'window' }))) as Record<string, string>
    expect(crash.k).toBe('render-process-gone')
    expect(crash.w).toBe('window')
  })
})

describe('journal — plafond et rotation', () => {
  it('plafond injecté de 600 octets : rotation vers renderer-errors.1.log, jamais plus de deux fichiers', () => {
    const dir = join(root, 'logs')
    const cap = 600
    for (let i = 0; i < 40; i++) {
      expect(appendErrorLine(dir, formatErrorLine(entry({ raw: { message: `TypeError: erreur ${i}`, stack: '' } })), cap)).toBe(true)
      expect(statSync(join(dir, ERROR_LOG_FILE)).size).toBeLessThanOrEqual(cap)
      expect(readdirSync(dir).length).toBeLessThanOrEqual(2)
    }
    expect(readdirSync(dir).sort()).toEqual([ERROR_LOG_ROTATED_FILE, ERROR_LOG_FILE].sort())
    expect(statSync(join(dir, ERROR_LOG_ROTATED_FILE)).size).toBeLessThanOrEqual(cap)
    // La dernière entrée est dans le fichier courant, toutes les lignes restent valides.
    const current = parsedLines(dir)
    expect(current[current.length - 1].m).toBe('TypeError: erreur 39')
    for (const line of linesOf(join(dir, ERROR_LOG_ROTATED_FILE))) expect(() => JSON.parse(line)).not.toThrow()
  })

  it('une ligne plus grande que le plafond n’est pas écrite', () => {
    const dir = join(root, 'logs')
    expect(appendErrorLine(dir, formatErrorLine(entry({ raw: { message: 'x'.repeat(400), stack: '' } })), 200)).toBe(false)
    expect(existsSync(join(dir, ERROR_LOG_FILE))).toBe(false)
  })

  it('le plafond réel est de 1 Mo', () => {
    expect(MAX_ERROR_LOG_BYTES).toBe(1024 * 1024)
  })
})

describe('journal — purge des entrées de plus de 30 jours', () => {
  function line(ageMs: number, message: string): string {
    return formatErrorLine(entry({ now: NOW - ageMs, raw: { message, stack: '' } }))
  }

  it('31 jours : supprimée ; 29 jours : gardée ; ligne illisible : supprimée', () => {
    const dir = join(root, 'logs')
    mkdirSync(dir)
    const file = join(dir, ERROR_LOG_FILE)
    writeFileSync(
      file,
      [line(31 * DAY, 'vieille'), 'pas du json', line(29 * DAY, 'récente'), '[1,2]', '{"t":"pas une date"}', '', line(0, 'neuve')].join(
        '\n'
      ) + '\n'
    )
    purgeErrorLogFiles(dir, NOW)
    expect(linesOf(file).map((l) => (JSON.parse(l) as { m: string }).m)).toEqual(['récente', 'neuve'])
    expect(readdirSync(dir)).toEqual([ERROR_LOG_FILE])
    expect(ERROR_LOG_RETENTION_MS).toBe(30 * DAY)
  })

  it('un fichier vidé par la purge est supprimé ; un fichier vide aussi', () => {
    const dir = join(root, 'logs')
    mkdirSync(dir)
    writeFileSync(join(dir, ERROR_LOG_ROTATED_FILE), `${line(40 * DAY, 'a')}\n${line(31 * DAY, 'b')}\n`)
    writeFileSync(join(dir, ERROR_LOG_FILE), '')
    purgeErrorLogFiles(dir, NOW)
    expect(readdirSync(dir)).toEqual([])
  })

  it('fichier ou dossier absent : rien ne lève', () => {
    expect(() => purgeErrorLogFiles(join(root, 'absent'), NOW)).not.toThrow()
    const dir = join(root, 'logs')
    mkdirSync(dir)
    expect(() => purgeErrorLogFiles(dir, NOW)).not.toThrow()
    // Le « dossier » est un fichier.
    writeFileSync(join(root, 'fichier'), 'x')
    expect(() => purgeErrorLogFiles(join(root, 'fichier'), NOW)).not.toThrow()
  })

  it('rien à purger : le fichier n’est pas réécrit', () => {
    const dir = join(root, 'logs')
    mkdirSync(dir)
    const file = join(dir, ERROR_LOG_FILE)
    const text = `${line(DAY, 'a')}\n${line(0, 'b')}\n`
    writeFileSync(file, text)
    purgeErrorLogFiles(dir, NOW)
    expect(readFileSync(file, 'utf8')).toBe(text)
    expect(readdirSync(dir)).toEqual([ERROR_LOG_FILE])
  })
})

describe('journal — ne lève jamais', () => {
  it('dossier impossible à créer (un fichier porte ce nom) : false, sans exception', () => {
    const blocker = join(root, 'logs')
    writeFileSync(blocker, 'je suis un fichier')
    const line = formatErrorLine(entry())
    expect(() => appendErrorLine(blocker, line)).not.toThrow()
    expect(appendErrorLine(blocker, line)).toBe(false)
    expect(appendErrorLine(join(blocker, 'sous-dossier'), line)).toBe(false)
    expect(readFileSync(blocker, 'utf8')).toBe('je suis un fichier')
  })

  it('entrées absurdes : false ou une ligne valide, sans exception', () => {
    const dir = join(root, 'logs')
    expect(appendErrorLine(dir, '')).toBe(false)
    expect(appendErrorLine(dir, 42 as unknown as string)).toBe(false)
    const line = formatErrorLine({ ...entry(), raw: { message: 42, stack: null } as unknown as { message: string; stack: string } })
    expect(JSON.parse(line)).toMatchObject({ m: '', s: '' })
  })
})

describe('journal — limiteur de débit', () => {
  it('la 31e entrée de la même fenêtre dans la minute est refusée ; acceptée une minute plus tard', () => {
    const limiter = new ErrorRateLimiter()
    for (let i = 0; i < 30; i++) expect(limiter.allow(1, 1_000 + i)).toBe(true)
    expect(limiter.allow(1, 1_100)).toBe(false)
    // Une autre fenêtre n'est pas touchée.
    expect(limiter.allow(2, 1_100)).toBe(true)
    expect(limiter.allow(1, 1_000 + 59_999)).toBe(false)
    expect(limiter.allow(1, 1_000 + 60_000)).toBe(true)
  })

  it('le plafond global (120 par minute) s’applique à plusieurs fenêtres', () => {
    expect(RENDERER_RATE_LIMITS).toEqual({ perKey: 30, total: 120, windowMs: 60_000 })
    const limiter = new ErrorRateLimiter()
    for (let key = 1; key <= 4; key++) for (let i = 0; i < 30; i++) expect(limiter.allow(key, 0)).toBe(true)
    expect(limiter.allow(5, 10)).toBe(false)
    expect(limiter.allow(6, 10)).toBe(false)
    expect(limiter.allow(5, 60_000)).toBe(true)
  })

  it('oublier une fenêtre libère son compteur, pas le plafond global', () => {
    const limiter = new ErrorRateLimiter({ perKey: 2, total: 3, windowMs: 1_000 })
    expect(limiter.allow('a', 0)).toBe(true)
    expect(limiter.allow('a', 0)).toBe(true)
    expect(limiter.allow('a', 0)).toBe(false)
    limiter.forget('a')
    expect(limiter.trackedKeys()).toBe(0)
    expect(limiter.allow('a', 0)).toBe(true)
    expect(limiter.allow('b', 0)).toBe(false)
  })

  it('horloge revenue en arrière : la fenêtre n’est pas bloquée', () => {
    const limiter = new ErrorRateLimiter({ perKey: 1, total: 10, windowMs: 60_000 })
    expect(limiter.allow(1, 3_600_000)).toBe(true)
    expect(limiter.allow(1, 0)).toBe(true)
  })
})

// ——— Partie 2 : le câblage Electron ———

type ErrorLogModule = typeof import('../src/main/errorLog')

describe('errorLog.ts — câblage', () => {
  let errorLog: ErrorLogModule
  let logs: string

  beforeEach(async () => {
    state.userData = join(root, 'userData')
    state.isPackaged = true
    state.getPathThrows = false
    state.handlers.clear()
    state.handleCalls = 0
    state.closed.length = 0
    state.gone.length = 0
    logs = join(state.userData, 'logs')
    vi.resetModules()
    errorLog = await import('../src/main/errorLog')
  })

  function invoke(payload: unknown, sender: unknown = { id: 7 }): unknown {
    const handler = state.handlers.get('app:log-renderer-error')
    if (!handler) throw new Error('canal non enregistré')
    return handler({ sender }, payload)
  }

  it('installMainProcessGuards : une uncaughtException est écrite masquée (dossier de l’utilisateur, application)', () => {
    const proc = new EventEmitter()
    errorLog.installMainProcessGuards(proc)
    const error = new Error(
      `Cannot load ${FAKE_HOME}/.config/COSINT/boards.json from ${FAKE_APP}/out/main/index.js (${FAKE_EXE})`
    )
    expect(() => proc.emit('uncaughtException', error)).not.toThrow()
    const [line] = parsedLines(logs)
    expect(line).toMatchObject({ v: '2.0.0', p: 'main', k: 'uncaughtException', w: 'main' })
    expect(line.m).toBe(
      'Error: Cannot load <user>/.config/COSINT/boards.json from <app>/out/main/index.js (<app>/cosint)'
    )
    expect(readFileSync(join(logs, ERROR_LOG_FILE), 'utf8')).not.toContain('jdupont')
  })

  it('installMainProcessGuards : un rejet avec un objet du tableau n’écrit que son type', () => {
    const proc = new EventEmitter()
    errorLog.installMainProcessGuards(proc)
    proc.emit('unhandledRejection', { nom: 'Jean Dupont', titre: 'Affaire' })
    const [line] = parsedLines(logs)
    expect(line).toMatchObject({ p: 'main', k: 'unhandledRejection', m: 'Non-Error value: [object Object]', s: '' })
    expect(JSON.stringify(line)).not.toMatch(/Jean|Affaire/)
  })

  it('un gestionnaire dont l’écriture échoue ne lève pas', () => {
    const proc = new EventEmitter()
    errorLog.installMainProcessGuards(proc)
    // Le dossier des journaux ne peut pas être créé : un fichier porte ce nom.
    mkdirSync(state.userData)
    writeFileSync(logs, 'fichier')
    expect(() => proc.emit('uncaughtException', new Error('a'))).not.toThrow()
    expect(() => proc.emit('unhandledRejection', new Error('b'))).not.toThrow()
    // Electron ne donne pas le dossier.
    state.getPathThrows = true
    expect(() => proc.emit('uncaughtException', new Error('c'))).not.toThrow()
    // Développement : la console elle-même lève (EPIPE).
    state.getPathThrows = false
    state.isPackaged = false
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {
      throw new Error('EPIPE')
    })
    expect(() => proc.emit('uncaughtException', new Error('d'))).not.toThrow()
    expect(consoleError).toHaveBeenCalledTimes(1)
    expect(readFileSync(logs, 'utf8')).toBe('fichier')
  })

  it('en développement, l’erreur d’origine est aussi affichée dans la console', () => {
    state.isPackaged = false
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const proc = new EventEmitter()
    errorLog.installMainProcessGuards(proc)
    const error = new Error('visible')
    proc.emit('uncaughtException', error)
    expect(consoleError).toHaveBeenCalledWith('[COSINT] uncaughtException :', error)
    expect(parsedLines(logs)).toHaveLength(1)
  })

  it('les écouteurs ne sont posés qu’une fois par processus', () => {
    const proc = new EventEmitter()
    errorLog.installMainProcessGuards(proc)
    errorLog.installMainProcessGuards(proc)
    expect(proc.listenerCount('uncaughtException')).toBe(1)
    expect(proc.listenerCount('unhandledRejection')).toBe(1)
  })

  it('une erreur du processus principal en boucle : 30 entrées par minute au plus', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    for (let i = 0; i < 30; i++) expect(errorLog.writeMainError('uncaughtException', new Error(`e${i}`))).toBe(true)
    expect(errorLog.writeMainError('uncaughtException', new Error('e30'))).toBe(false)
    vi.setSystemTime(NOW + 60_000)
    expect(errorLog.writeMainError('unhandledRejection', new Error('e31'))).toBe(true)
    expect(parsedLines(logs)).toHaveLength(31)
  })

  it('le dossier est relu à chaque écriture (userData remplacé après le chargement)', () => {
    expect(errorLog.writeMainError('uncaughtException', new Error('avant'))).toBe(true)
    const before = logs
    state.userData = join(root, 'autre-profil')
    expect(errorLog.writeMainError('uncaughtException', new Error('après'))).toBe(true)
    expect(parsedLines(before).map((l) => l.m)).toEqual(['Error: avant'])
    expect(parsedLines(join(state.userData, 'logs')).map((l) => l.m)).toEqual(['Error: après'])
  })

  it('setupErrorLog : le canal est enregistré une seule fois', () => {
    errorLog.setupErrorLog()
    errorLog.setupErrorLog()
    expect(state.handleCalls).toBe(1)
    expect(state.handlers.has('app:log-renderer-error')).toBe(true)
    expect(state.gone).toHaveLength(1)
    expect(state.closed).toHaveLength(1)
  })

  it('canal : rapport valide écrit masqué, champs en trop ignorés', () => {
    errorLog.setupErrorLog()
    const result = invoke({
      kind: 'boundary',
      scope: 'node',
      message: 'TypeError: Cannot read properties of undefined (reading \'Affaire Dupont\')',
      stack: `TypeError\n    at EntityNode (file://${FAKE_APP}/out/renderer/assets/index-BcD3.js:812:45)`,
      board: { titre: 'Affaire Dupont' },
      t: '1999-01-01T00:00:00.000Z'
    })
    expect(result).toBe(true)
    const [line] = parsedLines(logs)
    expect(Object.keys(line)).toEqual(['t', 'v', 'p', 'k', 'w', 'm', 's'])
    expect(line).toMatchObject({ p: 'renderer', k: 'boundary', w: 'node' })
    expect(line.t).not.toBe('1999-01-01T00:00:00.000Z')
    expect(line.s).toContain('<app>/out/renderer/assets/index-BcD3.js:812:45')
    expect(JSON.stringify(line)).not.toMatch(/Dupont|Affaire/)
  })

  it('canal : type et longueur vérifiés, ne lève jamais', () => {
    errorLog.setupErrorLog()
    expect(invoke(null)).toBe(false)
    expect(invoke(42)).toBe(false)
    expect(invoke('TypeError')).toBe(false)
    expect(invoke({ message: 42 })).toBe(false)
    expect(invoke([{ message: 'x' }])).toBe(false)
    expect(existsSync(join(logs, ERROR_LOG_FILE))).toBe(false)
    // Nature et endroit inconnus : ramenés à une valeur de la liste.
    expect(invoke({ kind: 'forged', scope: 'ailleurs', message: 'x', stack: 7 })).toBe(true)
    expect(parsedLines(logs)[0]).toMatchObject({ k: 'error', w: 'window', m: 'x', s: '' })
    // Un message de 1 Mo est coupé.
    expect(invoke({ kind: 'error', scope: 'root', message: 'y'.repeat(1024 * 1024), stack: 'z'.repeat(1024 * 1024) })).toBe(true)
    const big = parsedLines(logs)[1] as { m: string; s: string }
    expect(big.m.length).toBeLessThanOrEqual(MAX_ERROR_MESSAGE)
    expect(big.m.length + big.s.length).toBeLessThanOrEqual(MAX_ERROR_TOTAL)
    // Expéditeur sans identité, écriture impossible : false ou true, jamais d'exception.
    expect(invoke({ message: 'sans expéditeur' }, null)).toBe(true)
    state.getPathThrows = true
    expect(invoke({ message: 'x' })).toBe(false)
  })

  it('canal : 30 entrées par minute et par fenêtre ; la fenêtre fermée est oubliée', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    errorLog.setupErrorLog()
    for (let i = 0; i < 30; i++) expect(invoke({ message: `e${i}` }, { id: 7 })).toBe(true)
    expect(invoke({ message: 'e30' }, { id: 7 })).toBe(false)
    expect(invoke({ message: 'autre fenêtre' }, { id: 8 })).toBe(true)
    // Fenêtre 7 fermée : son compteur disparaît (un nouvel identifiant la remplacera).
    for (const listener of state.closed) listener(7)
    expect(invoke({ message: 'après fermeture' }, { id: 7 })).toBe(true)
    expect(invoke({ message: 'e31' }, { id: 8 })).toBe(true)
    vi.setSystemTime(NOW + 60_000)
    for (let i = 0; i < 30; i++) expect(invoke({ message: `f${i}` }, { id: 9 })).toBe(true)
    expect(invoke({ message: 'f30' }, { id: 9 })).toBe(false)
  })

  it('canal : 120 entrées par minute au total, toutes fenêtres réunies', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    errorLog.setupErrorLog()
    for (let id = 1; id <= 4; id++) for (let i = 0; i < 30; i++) expect(invoke({ message: `w${id}-${i}` }, { id })).toBe(true)
    expect(invoke({ message: 'de trop' }, { id: 5 })).toBe(false)
    expect(parsedLines(logs)).toHaveLength(120)
  })

  it('renderer disparu : une entrée qui ne contient que la raison', () => {
    errorLog.setupErrorLog()
    const [gone] = state.gone
    gone(7, 'crashed')
    gone(7, 'oom\n{"k":"forged"}')
    gone(7, undefined)
    const lines = parsedLines(logs)
    expect(lines.map((l) => l.m)).toEqual(['crashed', 'unknown', 'unknown'])
    for (const line of lines) expect(line).toMatchObject({ p: 'renderer', k: 'render-process-gone', w: 'window', s: '' })
  })

  it('purgeErrorLog : les entrées de plus de 30 jours disparaissent, sans exception', () => {
    mkdirSync(logs, { recursive: true })
    const old = formatErrorLine(entry({ now: Date.now() - 31 * DAY, raw: { message: 'vieille', stack: '' } }))
    const fresh = formatErrorLine(entry({ now: Date.now() - DAY, raw: { message: 'récente', stack: '' } }))
    writeFileSync(join(logs, ERROR_LOG_FILE), `${old}\n${fresh}\n`)
    writeFileSync(join(logs, ERROR_LOG_ROTATED_FILE), `${old}\n`)
    errorLog.purgeErrorLog()
    expect(parsedLines(logs).map((l) => l.m)).toEqual(['récente'])
    expect(existsSync(join(logs, ERROR_LOG_ROTATED_FILE))).toBe(false)
    state.getPathThrows = true
    expect(() => errorLog.purgeErrorLog()).not.toThrow()
  })
})
