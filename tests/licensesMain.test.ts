/**
 * v2.0 (T-0017, L9) — Paramètres › À propos › « Licences des logiciels tiers » : canal sans
 * argument `app:open-licenses` (src/main/licenses.ts), avec un Electron simulé.
 *
 *  1. chemin du fichier : `resources/` empaqueté, racine du dépôt en développement ;
 *  2. le canal ne lit aucun argument : un chemin forgé par le renderer est ignoré ;
 *  3. le fichier est TOUJOURS montré, sélectionné dans son dossier (showItemInFolder), jamais
 *     ouvert dans un programme (openPath n'est jamais appelé : choix du propriétaire, 10/12) ;
 *  4. fichier absent, ou refus du système : false, rien de montré, aucune exception ;
 *  5. canal enregistré une seule fois ;
 *  6. le nom du fichier est celui que livre electron-builder.yml et que vérifie le contrôle du
 *     paquet ; index.ts enregistre le canal, le préload l'appelle sans argument.
 *
 * Le module garde un état (garde d'enregistrement) : vi.resetModules() entre les cas.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ROOT = resolve(__dirname, '..')

type Handler = (event: { sender: unknown }, ...args: unknown[]) => unknown

const h = vi.hoisted(() => ({
  packaged: false,
  appPath: '',
  handlers: new Map<string, Handler>(),
  registered: [] as string[],
  /** Chaque appel à shell.openPath. */
  opened: [] as string[],
  /** Chaque appel à shell.showItemInFolder. */
  shown: [] as string[],
  /** Ce que rend shell.openPath ('' = ouvert). */
  openResult: '',
  openThrows: false,
  showThrows: false
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return h.packaged
    },
    getAppPath: () => h.appPath
  },
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      h.registered.push(channel)
      // Comme Electron : un second gestionnaire pour le même canal lève.
      if (h.handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`)
      h.handlers.set(channel, fn)
    }
  },
  shell: {
    openPath: async (path: string) => {
      h.opened.push(path)
      if (h.openThrows) throw new Error('refus du système')
      return h.openResult
    },
    showItemInFolder: (path: string) => {
      h.shown.push(path)
      if (h.showThrows) throw new Error('refus du système')
    }
  }
}))

const hadResourcesPath = Object.prototype.hasOwnProperty.call(process, 'resourcesPath')
const previousResourcesPath = (process as { resourcesPath?: unknown }).resourcesPath

function setResourcesPath(value: string | undefined): void {
  Object.defineProperty(process, 'resourcesPath', { value, configurable: true, writable: true, enumerable: false })
}

async function load(): Promise<typeof import('../src/main/licenses')> {
  const licenses = await import('../src/main/licenses')
  licenses.registerLicensesIpc()
  return licenses
}

/** Appelle le canal comme le ferait le renderer, avec les arguments donnés. */
async function invoke(...args: unknown[]): Promise<unknown> {
  const handler = h.handlers.get('app:open-licenses')
  if (!handler) throw new Error('canal app:open-licenses non enregistré')
  return await handler({ sender: { id: 1 } }, ...args)
}

const REPO_FILE = join(ROOT, 'THIRD_PARTY.md')

beforeEach(() => {
  vi.resetModules()
  h.packaged = false
  h.appPath = ROOT
  h.handlers.clear()
  h.registered.length = 0
  h.opened.length = 0
  h.shown.length = 0
  h.openResult = ''
  h.openThrows = false
  h.showThrows = false
  setResourcesPath(undefined)
})

afterEach(() => {
  if (hadResourcesPath) setResourcesPath(previousResourcesPath as string | undefined)
  else delete (process as { resourcesPath?: unknown }).resourcesPath
})

describe('licences — chemin du fichier', () => {
  it('1. resources/ une fois empaqueté, racine de l’application en développement', async () => {
    const { licensesFile, LICENSES_FILE_NAME } = await import('../src/main/licenses')
    expect(LICENSES_FILE_NAME).toBe('THIRD_PARTY.md')
    const paths = { resourcesPath: join('C:', 'Program Files', 'COSINT', 'resources'), appPath: join('D:', 'dev', 'COSINT') }
    expect(licensesFile({ isPackaged: true, ...paths })).toBe(join(paths.resourcesPath, 'THIRD_PARTY.md'))
    expect(licensesFile({ isPackaged: false, ...paths })).toBe(join(paths.appPath, 'THIRD_PARTY.md'))
  })
})

describe('licences — canal app:open-licenses', () => {
  it('2. développement : montre le THIRD_PARTY.md du dépôt ; les arguments du renderer sont ignorés', async () => {
    await load()
    expect(await invoke()).toBe(true)
    expect(h.shown).toEqual([REPO_FILE])
    // Chemins forgés : jamais lus, le même fichier est montré.
    for (const forged of ['C:\\Windows\\System32\\calc.exe', '../../etc/passwd', { path: '/bin/sh' }, 42, null]) {
      expect(await invoke(forged, 'second argument')).toBe(true)
    }
    expect(h.shown).toEqual(Array(6).fill(REPO_FILE))
    expect(h.opened).toEqual([])
  })

  it('2. empaqueté : montre le fichier de resources/, pas celui du dossier de l’application', async () => {
    h.packaged = true
    // resources/ simulé par la racine du dépôt (le fichier y est) ; l'application par un dossier sans lui.
    setResourcesPath(ROOT)
    h.appPath = join(ROOT, 'src')
    await load()
    expect(await invoke(join(ROOT, 'package.json'))).toBe(true)
    expect(h.shown).toEqual([REPO_FILE])
  })

  it('3. toujours montré dans son dossier, jamais ouvert dans un programme (openPath jamais appelé)', async () => {
    await load()
    // Que le système sache ouvrir un .md ou non, le fichier est seulement montré, sélectionné.
    for (const openResult of ['', 'Failed to open path']) {
      h.openResult = openResult
      expect(await invoke()).toBe(true)
    }
    expect(h.shown).toEqual([REPO_FILE, REPO_FILE])
    expect(h.opened).toEqual([])
    expect(readFileSync(join(ROOT, 'src/main/licenses.ts'), 'utf8')).not.toContain('shell.openPath(')
  })

  it('4. fichier absent : false, rien d’ouvert ni de montré', async () => {
    h.appPath = join(ROOT, 'src')
    await load()
    expect(await invoke()).toBe(false)
    // Empaqueté sans resourcesPath lisible : false aussi, sans exception.
    h.packaged = true
    setResourcesPath(undefined)
    expect(await invoke()).toBe(false)
    // Dossier de l'application inexistant.
    h.packaged = false
    h.appPath = join(ROOT, 'tests', '__licenses_absent__')
    expect(await invoke()).toBe(false)
    expect(h.opened).toEqual([])
    expect(h.shown).toEqual([])
  })

  it('4. refus du système : false, sans exception ni promesse rejetée', async () => {
    h.showThrows = true
    await load()
    await expect(invoke()).resolves.toBe(false)
    expect(h.shown).toEqual([REPO_FILE])
    expect(h.opened).toEqual([])
  })

  it('5. enregistré une seule fois, même appelé deux fois', async () => {
    const licenses = await load()
    expect(() => licenses.registerLicensesIpc()).not.toThrow()
    expect(h.registered).toEqual(['app:open-licenses'])
    expect(licenses.LICENSES_CHANNEL).toBe('app:open-licenses')
  })
})

describe('licences — contrats avec le paquet, index.ts et le préload', () => {
  const source = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8')

  it('6. le fichier est celui que livre electron-builder.yml et que vérifie le contrôle du paquet', async () => {
    const { LICENSES_FILE_NAME } = await import('../src/main/licenses')
    const lines = source('electron-builder.yml').split(/\r?\n/)
    const start = lines.indexOf('extraResources:')
    expect(start).toBeGreaterThanOrEqual(0)
    const rest = lines.slice(start + 1)
    const end = rest.findIndex((line) => /^[A-Za-z]/.test(line))
    const block = (end === -1 ? rest : rest.slice(0, end)).map((line) => line.trim())
    const at = block.indexOf(`- from: ${LICENSES_FILE_NAME}`)
    expect(at).toBeGreaterThanOrEqual(0)
    // Posé à la racine de resources/, sous le même nom.
    expect(block[at + 1]).toBe(`to: ${LICENSES_FILE_NAME}`)
    expect(source('scripts/check-packaged.mjs')).toContain(`'${LICENSES_FILE_NAME}'`)
  })

  it('6. le canal ne déclare aucun paramètre ; index.ts l’enregistre ; le préload l’appelle sans argument', () => {
    const main = source('src/main/licenses.ts')
    expect(main).toContain('ipcMain.handle(LICENSES_CHANNEL, (): Promise<boolean> => openLicenses())')
    expect(main.match(/ipcMain\.handle\(/g)).toHaveLength(1)
    // Rien ne s'ouvre ailleurs que par showItemInFolder (pas de navigateur, pas de réseau).
    expect(main).not.toContain('openExternal')
    const index = source('src/main/index.ts')
    expect(index).toContain("import { registerLicensesIpc } from './licenses'")
    expect(index.indexOf('registerLicensesIpc()')).toBeGreaterThan(index.indexOf('setupIpc()'))
    // Le menu n'enregistre pas ce canal (liste fixée par tests/menuMain.test.ts).
    expect(source('src/main/menu.ts')).not.toContain('open-licenses')
    expect(source('src/preload/index.ts')).toContain(
      "openLicenses: (): Promise<boolean> => ipcRenderer.invoke('app:open-licenses'),"
    )
    expect(source('src/preload/index.d.ts')).toContain('openLicenses: () => Promise<boolean>')
  })
})
