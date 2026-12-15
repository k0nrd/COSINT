/**
 * v2.0 — « Analyser un fichier… » (ExifTool sur le fichier ORIGINAL) :
 *  - parties pures : validation de la demande (id seul), extension acceptée, libellé
 *    du fichier, contrôle de l'entrée du catalogue, plan du bouton ;
 *  - copie bornée (addonsFileRun.ts) sur de vrais fichiers ;
 *  - cycle complet dans le main avec un dialogue natif SIMULÉ et runCli simulé :
 *    le renderer n'envoie que l'id, le chemin vient du dialogue, la copie est passée
 *    après « -- », seul le nom du fichier revient, tout est nettoyé.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'

type Cli = (exe: string, pre: string[], argv: string[], opts: RunCliOptions) => Promise<RunCliResult>

const h = vi.hoisted(() => ({
  cli: null as Cli | null,
  openDialog: null as null | (() => { canceled: boolean; filePaths: string[] } | Promise<{ canceled: boolean; filePaths: string[] }>),
  openCalls: [] as Array<{ title?: string; filters?: Array<{ extensions: string[] }>; properties?: string[] }>
}))

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '9.9.9', quit: () => undefined },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showMessageBox: async () => ({ response: 0, checkboxChecked: true }),
    showOpenDialog: async (a: unknown, b?: unknown) => {
      h.openCalls.push((b ?? a) as (typeof h.openCalls)[number])
      if (!h.openDialog) throw new Error('dialogue inattendu')
      return h.openDialog()
    }
  },
  ipcMain: { handle: () => undefined },
  net: { fetch: () => Promise.reject(new Error('aucun réseau dans ce test')) }
}))

vi.mock('../src/main/cosintCli', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/cosintCli')>()
  return { ...real, runCli: (exe: string, pre: string[], argv: string[], opts: RunCliOptions) => (h.cli as Cli)(exe, pre, argv, opts) }
})

import { runAddonFile, setAddonConsent, setupAddons } from '../src/main/addons'
import { checkInputFile, copyInputFile } from '../src/main/addonsFileRun'
import {
  ADDON_LIMITS,
  addonById,
  addonEntryProblems,
  addonPlatformKey,
  fileRunExtension,
  fileRunLabel,
  validateAddonFileRunRequest,
  type AddonCatalogEntry,
  type AddonInfo
} from '../src/shared/addonCatalog'
import { addonCommand, addonPaths, expectedDigest, writeAddonState } from '../src/main/addonsCore'
import type { ModuleEvent } from '../src/shared/cosintModules'
import { addonFileRunPlan, fileRunAddons } from '@/components/modules/addons/addonUi'

const exiftool = addonById('exiftool')!
const PLATFORM = addonPlatformKey(process.platform, process.arch)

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

/** Octets d'un JPEG minimal (seuls les octets magiques comptent ici). */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 7)])

// ─────────────────────────────────────────────────────────────────────
// Parties pures.
// ─────────────────────────────────────────────────────────────────────

describe('demande et entrée du catalogue', () => {
  it('seuls id et lang sont lus ; tout chemin fourni par le renderer est ignoré', () => {
    const v = validateAddonFileRunRequest({ id: 'exiftool', lang: 'en', path: 'C:/Windows/System32/config/SAM' })
    expect(v).toMatchObject({ ok: true, lang: 'en' })
    expect(v.ok && Object.keys(v)).toEqual(['ok', 'entry', 'lang'])
  })

  it('refuse un add-on sans fileRun, un id inconnu ou une charge non objet', () => {
    expect(validateAddonFileRunRequest({ id: 'sherlock' })).toEqual({ ok: false, error: 'invalid-request' })
    expect(validateAddonFileRunRequest({ id: '../exiftool' })).toEqual({ ok: false, error: 'invalid-request' })
    expect(validateAddonFileRunRequest('exiftool')).toEqual({ ok: false, error: 'invalid-request' })
    expect(validateAddonFileRunRequest(null)).toEqual({ ok: false, error: 'invalid-request' })
  })

  it('langue inconnue → fr', () => {
    expect(validateAddonFileRunRequest({ id: 'exiftool', lang: 'de' })).toMatchObject({ ok: true, lang: 'fr' })
  })

  it('extension : liste blanche, insensible à la casse, dernier segment seulement', () => {
    expect(fileRunExtension(exiftool, 'C:\\Users\\a\\Photo.JPG')).toBe('jpg')
    expect(fileRunExtension(exiftool, '/home/a/scan.pdf')).toBe('pdf')
    expect(fileRunExtension(exiftool, '/home/a/rapport.final.DOCX')).toBe('docx')
    expect(fileRunExtension(exiftool, '/home/a/clip.MOV')).toBe('mov')
    expect(fileRunExtension(exiftool, '/home/a/script.exe')).toBeNull()
    expect(fileRunExtension(exiftool, '/home/a/archive.tar.gz')).toBeNull()
    expect(fileRunExtension(exiftool, '/home/a/.jpg')).toBeNull()
    expect(fileRunExtension(exiftool, '/home/a/sans-extension')).toBeNull()
    expect(fileRunExtension(exiftool, '/home/a.jpg/fichier')).toBeNull()
    expect(fileRunExtension(exiftool, 'x.')).toBeNull()
    expect(fileRunExtension(exiftool, 42)).toBeNull()
    expect(fileRunExtension({}, '/a/b.jpg')).toBeNull()
  })

  it('libellé : nom sans dossier, contrôles et bidi retirés, borné', () => {
    expect(fileRunLabel('C:\\Users\\Jean Dupont\\Images\\IMG_0001.jpg')).toBe('IMG_0001.jpg')
    expect(fileRunLabel('/home/u/a\u202egpj.exe')).toBe('agpj.exe')
    expect(fileRunLabel('/tmp/  plusieurs   espaces .png')).toBe('plusieurs espaces .png')
    expect(fileRunLabel('/tmp/')).toBe('file')
    expect(fileRunLabel(undefined)).toBe('file')
    expect(fileRunLabel(`/tmp/${'a'.repeat(5000)}.jpg`).length).toBe(ADDON_LIMITS.maxTargetLength)
  })

  it('entrée ExifTool valide ; fileRun mal formé signalé', () => {
    expect(addonEntryProblems(exiftool)).toEqual([])
    const bad = (fileRun: unknown, input: AddonCatalogEntry['input'] = 'imageBytes'): string[] =>
      addonEntryProblems({ ...exiftool, input, fileRun } as AddonCatalogEntry)
    expect(bad({ extensions: [], maxBytes: 1 })).toContain('fileRun.extensions')
    expect(bad({ extensions: ['JPG'], maxBytes: 1 })).toContain('fileRun.extensions')
    expect(bad({ extensions: ['jpg', 'jpg'], maxBytes: 1 })).toContain('fileRun.extensions')
    expect(bad({ extensions: ['jpg'], maxBytes: ADDON_LIMITS.maxFileRunBytes + 1 })).toContain('fileRun.maxBytes')
    expect(bad({ extensions: ['jpg'], maxBytes: 1 }, 'text')).toContain('fileRun.input')
  })

  it('ExifTool : formats courants (images, PDF, Office, vidéo) et plafond de 200 Mo', () => {
    expect(exiftool.fileRun?.extensions).toEqual(
      expect.arrayContaining(['jpg', 'jpeg', 'png', 'heic', 'tiff', 'webp', 'gif', 'pdf', 'docx', 'mp4', 'mov'])
    )
    expect(exiftool.fileRun?.maxBytes).toBe(200 * 1024 * 1024)
    expect(fileRunAddons().map((e) => e.id)).toEqual(['exiftool'])
  })
})

describe('plan du bouton « Analyser un fichier… »', () => {
  const ready: AddonInfo = {
    id: 'exiftool',
    state: 'installed',
    consent: true,
    problem: null,
    installing: false,
    running: false
  } as AddonInfo

  it('masqué pour un add-on sans fileRun', () => {
    expect(addonFileRunPlan(addonById('sherlock'), ready, true)).toEqual({ show: false, disabledBy: null })
  })
  it('actif si prêt et un tableau éditable est ouvert', () => {
    expect(addonFileRunPlan(exiftool, ready, true)).toEqual({ show: true, disabledBy: null })
  })
  it('désactivé avec la raison sinon', () => {
    expect(addonFileRunPlan(exiftool, ready, false).disabledBy).toBe('modules.addons.fileRun.noBoard')
    expect(addonFileRunPlan(exiftool, null, true).disabledBy).toBe('modules.addons.menu.notInstalled')
    expect(addonFileRunPlan(exiftool, { ...ready, consent: false }, true).disabledBy).toBe('modules.addons.menu.needsConsent')
    expect(addonFileRunPlan(exiftool, { ...ready, problem: 'network-disabled' }, true).disabledBy).toBe(
      'modules.addons.menu.problem.network-disabled'
    )
    expect(addonFileRunPlan(exiftool, { ...ready, running: true }, true).disabledBy).toBe('modules.addons.state.running')
  })
})

// ─────────────────────────────────────────────────────────────────────
// Copie bornée.
// ─────────────────────────────────────────────────────────────────────

describe('copie du fichier original', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cosint-filerun-copy-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('copie à l’identique sous input.<ext> (nom d’origine jamais repris)', async () => {
    const src = join(dir, '-rf --é ü.jpg')
    writeFileSync(src, JPEG)
    mkdirSync(join(dir, 'in'))
    const res = await copyInputFile(src, join(dir, 'in'), 'jpg', 10_000)
    expect(res).toEqual({ ok: true, file: join(dir, 'in', 'input.jpg'), size: JPEG.length })
    expect(readFileSync(join(dir, 'in', 'input.jpg'))).toEqual(JPEG)
  })

  it('trop volumineux, vide, dossier, absent : refusé, rien ne reste', async () => {
    const src = join(dir, 'a.jpg')
    writeFileSync(src, JPEG)
    mkdirSync(join(dir, 'in'))
    expect(await copyInputFile(src, join(dir, 'in'), 'jpg', 100)).toEqual({ ok: false, error: 'file-too-large' })
    writeFileSync(join(dir, 'vide.jpg'), '')
    expect(await copyInputFile(join(dir, 'vide.jpg'), join(dir, 'in'), 'jpg', 100)).toEqual({
      ok: false,
      error: 'file-unreadable'
    })
    expect(await copyInputFile(dir, join(dir, 'in'), 'jpg', 100)).toEqual({ ok: false, error: 'file-unreadable' })
    expect(await copyInputFile(join(dir, 'absent.jpg'), join(dir, 'in'), 'jpg', 100)).toEqual({
      ok: false,
      error: 'file-unreadable'
    })
    expect(await copyInputFile(src, join(dir, 'in'), '../x', 10_000)).toEqual({ ok: false, error: 'file-unreadable' })
    expect(existsSync(join(dir, 'in', 'input.jpg'))).toBe(false)
  })

  it('création exclusive : un input.<ext> existant n’est jamais écrasé', async () => {
    const src = join(dir, 'a.jpg')
    writeFileSync(src, JPEG)
    mkdirSync(join(dir, 'in'))
    writeFileSync(join(dir, 'in', 'input.jpg'), 'déjà là')
    expect(await copyInputFile(src, join(dir, 'in'), 'jpg', 10_000)).toEqual({ ok: false, error: 'file-unreadable' })
  })

  it('contrôle préalable : chemin absolu, fichier ordinaire, taille', async () => {
    const src = join(dir, 'a.jpg')
    writeFileSync(src, JPEG)
    expect(await checkInputFile(src, 10_000)).toEqual({ ok: true, size: JPEG.length })
    expect(await checkInputFile(src, 10)).toEqual({ ok: false, error: 'file-too-large' })
    expect(await checkInputFile('a.jpg', 10_000)).toEqual({ ok: false, error: 'file-unreadable' })
    expect(await checkInputFile(dir, 10_000)).toEqual({ ok: false, error: 'file-unreadable' })
  })
})

// ─────────────────────────────────────────────────────────────────────
// Cycle complet dans le main (dialogue simulé).
// ─────────────────────────────────────────────────────────────────────

const state = { userData: '', network: true }
const runs = new Map<string, AbortController>()
const events: ModuleEvent[] = []
const sender = {
  isDestroyed: () => false,
  send: (_channel: string, payload: ModuleEvent) => events.push(payload),
  once: () => undefined,
  removeListener: () => undefined
} as unknown as Electron.WebContents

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
    }, 10)
  })
}

async function waitFor(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('waitFor timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** ExifTool « installé » (état + exécutable factice) et consenti, sans réseau. */
async function fakeInstalled(): Promise<void> {
  const paths = addonPaths(state.userData, 'exiftool')
  const cmd = addonCommand(exiftool, paths, process.platform, PLATFORM)!
  mkdirSync(dirname(cmd.mustExist), { recursive: true })
  writeFileSync(cmd.mustExist, '')
  await writeAddonState(paths.stateFile, {
    id: 'exiftool',
    version: exiftool.version,
    installType: 'binary',
    digest: expectedDigest(exiftool, PLATFORM) ?? '',
    platform: PLATFORM,
    installedAt: new Date().toISOString()
  })
  expect(await setAddonConsent(sender, 'exiftool', true, 'en')).toEqual({ consent: true })
}

const GPS_JSON = JSON.stringify([
  {
    SourceFile: 'C:/tmp/cosint-addon-x/in/input.jpg',
    'System:FileName': 'input.jpg',
    'File:FileType': 'JPEG',
    'IFD0:Make': 'Canon',
    'IFD0:Model': 'Canon EOS 5D',
    'Composite:GPSLatitude': 48.8584,
    'Composite:GPSLongitude': 2.2945,
    'ExifTool:GeolocationCity': 'Paris',
    'ExifTool:GeolocationCountry': 'France'
  }
])

describe('main : addons:run-file', () => {
  let files = ''

  beforeAll(() => {
    setupAddons({
      getUserData: () => state.userData,
      getLocksDir: () => join(__dirname, '..', 'addons', 'locks'),
      isNetworkAllowed: () => state.network,
      isQuitting: () => false,
      runs,
      maxConcurrentRuns: 4,
      findSystemPython: async () => ({ ok: false, problem: 'python-missing' })
    })
  })

  beforeEach(() => {
    state.userData = mkdtempSync(join(tmpdir(), 'cosint-filerun-ud-'))
    files = mkdtempSync(join(tmpdir(), 'cosint-filerun-src-'))
    state.network = true
    events.length = 0
    h.openCalls.length = 0
    h.openDialog = null
    h.cli = null
  })

  afterEach(() => {
    rmSync(state.userData, { recursive: true, force: true })
    rmSync(files, { recursive: true, force: true })
  })

  it('non installé : refus AVANT tout dialogue', async () => {
    if (!PLATFORM) return
    expect(await runAddonFile(sender, { id: 'exiftool', lang: 'en' })).toEqual({ error: 'not-installed' })
    expect(h.openCalls).toHaveLength(0)
  })

  it('« 100 % local » : refus AVANT tout dialogue (échec fermé)', async () => {
    if (!PLATFORM) return
    await fakeInstalled()
    state.network = false
    expect(await runAddonFile(sender, { id: 'exiftool', lang: 'en' })).toEqual({ error: 'network-disabled' })
    expect(h.openCalls).toHaveLength(0)
  })

  it('dialogue annulé → declined, rien lancé', async () => {
    if (!PLATFORM) return
    await fakeInstalled()
    h.openDialog = () => ({ canceled: true, filePaths: [] })
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    expect(await runAddonFile(sender, { id: 'exiftool', lang: 'fr' })).toEqual({ error: 'declined' })
    expect(h.openCalls[0]).toMatchObject({ title: 'ExifTool — analyser un fichier', properties: ['openFile', 'dontAddToRecent'] })
    expect(h.openCalls[0].filters?.[0].extensions).toEqual([...exiftool.fileRun!.extensions])
  })

  it('succès : chemin du DIALOGUE (jamais celui du renderer), copie après « -- », GPS trouvé, tout nettoyé', async () => {
    if (!PLATFORM) return
    await fakeInstalled()
    const original = join(files, 'Vacances été 2024.JPG')
    writeFileSync(original, JPEG)
    h.openDialog = () => ({ canceled: false, filePaths: [original] })
    let seen: { argv: string[]; input: string; bytes: Buffer | null } | null = null
    h.cli = async (_exe, _pre, argv) => {
      const input = argv[argv.length - 1]
      seen = { argv, input, bytes: existsSync(input) ? readFileSync(input) : null }
      return ok({ stdout: GPS_JSON })
    }
    const res = await runAddonFile(sender, { id: 'exiftool', lang: 'en', path: join(files, 'autre.jpg') })
    expect(res).toMatchObject({ fileName: 'Vacances été 2024.JPG' })
    expect(Object.keys(res).sort()).toEqual(['fileName', 'runId'])
    const ev = await waitEvent((res as { runId: string }).runId)
    expect(ev.type).toBe('done')
    expect(seen).not.toBeNull()
    const { argv, input, bytes } = seen!
    expect(basename(input)).toBe('input.jpg')
    expect(basename(dirname(input))).toBe('in')
    expect(input.startsWith(files)).toBe(false)
    expect(argv[argv.length - 2]).toBe('--')
    expect(bytes).toEqual(JPEG)
    if (ev.type === 'done') {
      const findings = ev.report.outcomes[0].findings
      expect(findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'location', value: '48.8584, 2.2945' }),
          expect.objectContaining({ field: 'location', value: 'Paris, France' }),
          expect.objectContaining({ field: 'exif_make', value: 'Canon' })
        ])
      )
      expect(JSON.stringify(ev.report)).not.toContain(files)
      expect(ev.report.target).toEqual({ kind: 'image', value: 'Vacances été 2024.JPG' })
    }
    // Copie supprimée ; original intact.
    await waitFor(() => !existsSync(dirname(dirname(input))))
    expect(readFileSync(original)).toEqual(JPEG)
  })

  it('extension refusée, dossier, fichier trop gros : refus sans exécution', async () => {
    if (!PLATFORM) return
    await fakeInstalled()
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    const exe = join(files, 'outil.exe')
    writeFileSync(exe, 'MZ')
    h.openDialog = () => ({ canceled: false, filePaths: [exe] })
    expect(await runAddonFile(sender, { id: 'exiftool' })).toEqual({ error: 'file-unsupported' })

    const folder = join(files, 'dossier.jpg')
    mkdirSync(folder)
    h.openDialog = () => ({ canceled: false, filePaths: [folder] })
    expect(await runAddonFile(sender, { id: 'exiftool' })).toEqual({ error: 'file-unreadable' })

    const big = join(files, 'gros.jpg')
    writeFileSync(big, JPEG)
    const fileRun = exiftool.fileRun as { maxBytes: number }
    const saved = fileRun.maxBytes
    fileRun.maxBytes = 1024
    try {
      h.openDialog = () => ({ canceled: false, filePaths: [big] })
      expect(await runAddonFile(sender, { id: 'exiftool' })).toEqual({ error: 'file-too-large' })
    } finally {
      fileRun.maxBytes = saved
    }
    expect(events).toHaveLength(0)
  })

  it('consentement retiré pendant le dialogue : refusé après le choix', async () => {
    if (!PLATFORM) return
    await fakeInstalled()
    const original = join(files, 'a.jpg')
    writeFileSync(original, JPEG)
    h.openDialog = async () => {
      await setAddonConsent(sender, 'exiftool', false, 'en')
      return { canceled: false, filePaths: [original] }
    }
    expect(await runAddonFile(sender, { id: 'exiftool' })).toEqual({ error: 'consent-required' })
    expect(events).toHaveLength(0)
  })
})
