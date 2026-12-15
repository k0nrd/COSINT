/**
 * v2.0 — Fonctions du processus principal des add-ons SANS electron
 * (src/main/addonsCore.ts) : consentement, empreintes, extraction sûre des archives,
 * sélection des fichiers de sortie, état d'installation, commande et environnement,
 * plus un passage complet « outil factice → fichiers → analyseur → rapport ».
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as zlib from 'node:zlib'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Dialogues natifs SIMULÉS (section « ligne adresse IP / VPN ») : chaque appel est noté,
// la réponse est choisie par le test. Le reste du fichier n'utilise pas electron.
const box = vi.hoisted(() => ({
  calls: [] as Array<{ detail?: string; message?: string; checkboxLabel?: string }>,
  answer: { response: 0, checkboxChecked: true }
}))
// Réseau simulé : `budget` = nombre de réponses « autorisé » restantes (null = toujours).
// budget = 1 : le premier contrôle de startRun passe, celui d'après le dialogue refuse,
// donc aucun processus n'est jamais lancé.
const net = vi.hoisted(() => ({ budget: null as number | null }))

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '9.9.9', quit: () => undefined },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showMessageBox: async (a: unknown, b?: unknown) => {
      box.calls.push((b ?? a) as (typeof box.calls)[number])
      return { ...box.answer }
    }
  },
  ipcMain: { handle: () => undefined },
  net: { fetch: () => Promise.reject(new Error('aucun réseau dans ce test')) }
}))

import { addonConsentDetail, addonRunConfirmDetail, runAddonText, setAddonConsent, setupAddons } from '../src/main/addons'
import { ADDON_CATALOG, addonById, type AddonCatalogEntry } from '../src/shared/addonCatalog'
import { fr as i18nFr } from '../src/renderer/src/i18n/fr'
import { en as i18nEn } from '../src/renderer/src/i18n/en'
import { pl as i18nPl } from '../src/renderer/src/i18n/pl'
import { buildAddonReport } from '../src/shared/addonParsers'
import { parseCsvObjects, findingCollector } from '../src/shared/addons/parseUtil'
import {
  addonCommand,
  addonConsentKey,
  addonInstallState,
  addonNeedsReinstall,
  addonPaths,
  addonRunEnv,
  addonRunHome,
  classifyPipError,
  collectOutputFiles,
  dirSize,
  executableExists,
  expectedDigest,
  hasValidConsent,
  isProcessAlive,
  lockFileDigest,
  OWNER_MARKER,
  parseTarGz,
  parseZip,
  pathExists,
  readAddonState,
  readConsents,
  safeArchivePath,
  sweepAddonLeftovers,
  sweepWorkDirs,
  venvFailureHint,
  writeAddonHomeFiles,
  writeAddonState,
  writeArchiveFiles,
  writeConsents,
  writeInputImage,
  type AddonState,
  type SweepOptions
} from '../src/main/addonsCore'
import { runCli, minimalEnv } from '../src/main/cosintCli'

function entry(id: string): AddonCatalogEntry {
  const e = addonById(id)
  if (!e) throw new Error(id)
  return e
}

let tmp: string
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cosint-addons-test-'))
})
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

// ─── Fabrication d'archives de test ────────────────────────────────

interface ZipItem {
  name: string
  data?: Buffer
  unixMode?: number
  method?: 0 | 8
  encrypted?: boolean
}

function crc32(data: Buffer): number {
  return (zlib as unknown as { crc32: (d: Uint8Array) => number }).crc32(data)
}

function makeZip(items: ZipItem[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const it of items) {
    const data = it.data ?? Buffer.alloc(0)
    const method = it.method ?? 8
    const comp = method === 8 ? zlib.deflateRawSync(data) : data
    const name = Buffer.from(it.name, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800 | (it.encrypted ? 1 : 0), 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc32(data) >>> 0, 14)
    local.writeUInt32LE(comp.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, comp)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(it.unixMode !== undefined ? (3 << 8) | 20 : 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800 | (it.encrypted ? 1 : 0), 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc32(data) >>> 0, 16)
    central.writeUInt32LE(comp.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(it.unixMode !== undefined ? (it.unixMode << 16) >>> 0 : 0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + comp.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(items.length, 8)
  eocd.writeUInt16LE(items.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

function tarHeader(name: string, size: number, type = '0', mode = 0o644): Buffer {
  const h = Buffer.alloc(512)
  h.write(name.slice(0, 100), 0, 'utf8')
  h.write(`${mode.toString(8).padStart(7, '0')}\0`, 100)
  h.write('0000000\0', 108)
  h.write('0000000\0', 116)
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
  h.write('00000000000\0', 136)
  h.write('        ', 148)
  h.write(type, 156)
  h.write('ustar\0', 257)
  h.write('00', 263)
  let sum = 0
  for (const b of h) sum += b
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return h
}

function tarEntry(name: string, data: Buffer | string = '', type = '0', mode = 0o644): Buffer {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data)
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512)
  return Buffer.concat([tarHeader(name, body.length, type, mode), body, pad])
}

function makeTarGz(parts: Buffer[]): Buffer {
  return zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]))
}

const LIMITS = { maxEntries: 100, maxTotalBytes: 1024 * 1024 }

// ─── Consentement et empreintes ────────────────────────────────────

describe('consentement', () => {
  it('clé = sha256(id|version|risk|notice.fr), invalidée par tout changement', () => {
    const h = entry('holehe')
    const key = addonConsentKey(h)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(addonConsentKey({ ...h })).toBe(key)
    expect(addonConsentKey({ ...h, version: '9.9' })).not.toBe(key)
    expect(addonConsentKey({ ...h, risk: 'active' })).not.toBe(key)
    expect(addonConsentKey({ ...h, notice: { ...h.notice, fr: `${h.notice.fr} !` } })).not.toBe(key)
    // La traduction anglaise seule ne change pas la clé (le texte de référence est fr).
    expect(addonConsentKey({ ...h, notice: { ...h.notice, en: 'x'.repeat(50) } })).toBe(key)
  })

  it('aller-retour consents.json ; fichier hostile ignoré', async () => {
    const file = join(tmp, 'consents.json')
    const h = entry('holehe')
    const map = await readConsents(file)
    expect(map.size).toBe(0)
    map.set('holehe', { key: addonConsentKey(h), at: 'now' })
    await writeConsents(file, map)
    const back = await readConsents(file)
    expect(hasValidConsent(back, h)).toBe(true)
    expect(hasValidConsent(back, entry('sherlock'))).toBe(false)
    expect(hasValidConsent(back, { ...h, version: '2' })).toBe(false)
    writeFileSync(file, JSON.stringify({ consents: { __proto__: { key: 'a'.repeat(64) }, 'Bad Id': { key: 'b'.repeat(64) } } }))
    expect((await readConsents(file)).size).toBe(0)
    writeFileSync(file, '{not json')
    expect((await readConsents(file)).size).toBe(0)
  })
})

describe('empreinte du verrou', () => {
  it('identique en LF, CRLF et avec BOM', () => {
    const lf = Buffer.from('a==1 --hash=sha256:' + 'a'.repeat(64) + '\n')
    const crlf = Buffer.from(lf.toString().replace(/\n/g, '\r\n'))
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), lf])
    expect(lockFileDigest(lf)).toBe(lockFileDigest(crlf))
    expect(lockFileDigest(lf)).toBe(lockFileDigest(bom))
    expect(lockFileDigest(lf)).not.toBe(lockFileDigest(Buffer.from('b==1')))
  })
})

// ─── Extraction sûre ───────────────────────────────────────────────

describe('safeArchivePath', () => {
  it.each([
    ['bin/tool', 'bin/tool'],
    ['./tool', 'tool'],
    ['a\\b\\c.exe', 'a/b/c.exe'],
    ['exiftool-13.36_64/exiftool(-k).exe', 'exiftool-13.36_64/exiftool(-k).exe'],
    ['dir/', 'dir'],
    ['./', '']
  ])('accepte %s', (input, out) => {
    expect(safeArchivePath(input)).toBe(out)
  })
  it.each(['../evil', 'a/../../evil', '/etc/passwd', 'C:/Windows/x', 'C:evil', 'a/CON', 'nul.txt', 'a:stream', 'trail.', 'trail ', 'a\u0001b', 'a/b?'])(
    'refuse %s',
    (input) => {
      expect(safeArchivePath(input)).toBeNull()
    }
  )
})

describe('parseZip', () => {
  it('extrait fichiers stockés et compressés, dossiers ignorés, bit exécutable', () => {
    const zip = makeZip([
      { name: 'pkg/', unixMode: 0o040755 },
      { name: 'pkg/tool', data: Buffer.from('#!/bin/sh\necho ok\n'), unixMode: 0o100755 },
      { name: 'pkg/README.md', data: Buffer.from('lisez-moi'.repeat(100)), method: 0 }
    ])
    const res = parseZip(zip, LIMITS)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.files.map((f) => f.path)).toEqual(['pkg/tool', 'pkg/README.md'])
    expect(res.files[0].executable).toBe(true)
    expect(res.files[1].data.toString()).toBe('lisez-moi'.repeat(100))
  })

  it.each([
    ['traversée', [{ name: '../evil.exe', data: Buffer.from('x') }], 'unsafe-path'],
    ['absolu', [{ name: '/abs', data: Buffer.from('x') }], 'unsafe-path'],
    ['lien symbolique', [{ name: 'link', data: Buffer.from('/etc/passwd'), unixMode: 0o120777 }], 'symlink'],
    ['chiffré', [{ name: 'a', data: Buffer.from('x'), encrypted: true }], 'encrypted'],
    [
      'doublon (casse)',
      [
        { name: 'A.txt', data: Buffer.from('1') },
        { name: 'a.txt', data: Buffer.from('2') }
      ],
      'duplicate'
    ]
  ] as Array<[string, ZipItem[], string]>)('refuse : %s', (_label, items, reason) => {
    const res = parseZip(makeZip(items), LIMITS)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.reason).toContain(reason)
  })

  it('refuse une bombe (taille extraite au-delà du plafond)', () => {
    const res = parseZip(makeZip([{ name: 'big', data: Buffer.alloc(2 * 1024 * 1024) }]), LIMITS)
    expect(res).toEqual({ ok: false, reason: 'too-large' })
  })

  it('refuse trop d’entrées, CRC faux, données corrompues', () => {
    const many = makeZip(Array.from({ length: 5 }, (_, i) => ({ name: `f${i}`, data: Buffer.from('x') })))
    expect(parseZip(many, { maxEntries: 3, maxTotalBytes: 1000 })).toEqual({ ok: false, reason: 'too-many-entries' })
    const zip = makeZip([{ name: 'a', data: Buffer.from('hello'), method: 0 }])
    zip[30 + 1] = 'X'.charCodeAt(0) // altère les données stockées
    expect(parseZip(zip, LIMITS).ok).toBe(false)
    expect(parseZip(Buffer.from('pas une archive'), LIMITS).ok).toBe(false)
  })
})

describe('parseTarGz', () => {
  it('extrait fichiers, préfixe ./, noms longs GNU et pax', () => {
    const long = `dir/${'n'.repeat(120)}.bin`
    const pax = Buffer.from(`${(' path=pax/name.txt\n'.length + 2).toString()} path=pax/name.txt\n`)
    const tgz = makeTarGz([
      tarEntry('./', '', '5', 0o755),
      tarEntry('./outil', 'ELF', '0', 0o755),
      tarEntry('././@LongLink', `${long}\0`, 'L'),
      tarEntry('ignored', 'long'),
      tarEntry('PaxHeader', pax, 'x'),
      tarEntry('short', 'pax')
    ])
    const res = parseTarGz(tgz, LIMITS)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.files.map((f) => f.path)).toEqual(['outil', long, 'pax/name.txt'])
    expect(res.files[0].executable).toBe(true)
  })

  it.each([
    ['lien symbolique', tarEntry('link', '', '2')],
    ['lien physique', tarEntry('hard', '', '1')],
    ['périphérique', tarEntry('dev', '', '3')],
    ['traversée', tarEntry('../../evil', 'x')],
    ['absolu', tarEntry('/etc/cron.d/x', 'x')]
  ])('refuse : %s', (_label, part) => {
    expect(parseTarGz(makeTarGz([part]), LIMITS).ok).toBe(false)
  })

  it('refuse une somme de contrôle fausse et une bombe gzip', () => {
    const bad = tarEntry('a', 'x')
    bad[0] = 'b'.charCodeAt(0)
    expect(parseTarGz(makeTarGz([bad]), LIMITS)).toEqual({ ok: false, reason: 'bad-checksum' })
    const bomb = zlib.gzipSync(Buffer.alloc(8 * 1024 * 1024))
    expect(parseTarGz(bomb, { maxEntries: 10, maxTotalBytes: 1024 })).toEqual({ ok: false, reason: 'too-large' })
  })
})

describe('writeArchiveFiles', () => {
  it('écrit sous le dossier cible uniquement, sans écraser', async () => {
    const dest = join(tmp, 'bin')
    await writeArchiveFiles(
      dest,
      [
        { path: 'a/tool', data: Buffer.from('1'), executable: true },
        { path: 'b.txt', data: Buffer.from('2'), executable: false }
      ],
      'a/tool',
      process.platform
    )
    expect(readFileSync(join(dest, 'a', 'tool'), 'utf8')).toBe('1')
    await expect(
      writeArchiveFiles(dest, [{ path: 'b.txt', data: Buffer.from('x'), executable: false }], null, process.platform)
    ).rejects.toThrow()
    await expect(
      writeArchiveFiles(dest, [{ path: '../escape', data: Buffer.from('x'), executable: false }], null, process.platform)
    ).rejects.toThrow()
    expect(existsSync(join(tmp, 'escape'))).toBe(false)
  })
})

// ─── Fichiers de sortie ────────────────────────────────────────────

describe('collectOutputFiles', () => {
  it('lit seulement les motifs attendus, plafonne taille et nombre, ignore les liens', async () => {
    const out = join(tmp, 'out')
    mkdirSync(join(out, 'nasa'), { recursive: true })
    writeFileSync(join(out, 'report_alice_simple.json'), '{"a":1}')
    writeFileSync(join(out, 'other.json'), 'nope')
    writeFileSync(join(out, 'nasa', 'nasa_1.json'), '{}')
    writeFileSync(join(out, 'nasa', 'nasa_2.json'), '{}')
    writeFileSync(join(out, 'big.csv'), 'x'.repeat(2048))
    writeFileSync(join(tmp, 'secret.json'), 'SECRET')
    let linked = false
    try {
      symlinkSync(join(tmp, 'secret.json'), join(out, 'report_link_simple.json'))
      linked = true
    } catch {
      // création de lien non autorisée (Windows sans mode développeur) : cas sauté
    }
    const files = await collectOutputFiles(out, [
      { pattern: 'report_*_simple.json', maxBytes: 1024, maxFiles: 5 },
      { pattern: '*/*.json', maxBytes: 1024, maxFiles: 1 },
      { pattern: '*.csv', maxBytes: 1024, maxFiles: 1 },
      { pattern: '../secret.json', maxBytes: 1024, maxFiles: 1 }
    ])
    expect(files.map((f) => f.name)).toEqual(['report_alice_simple.json', 'nasa/nasa_1.json'])
    expect(files.some((f) => f.text.includes('SECRET'))).toBe(false)
    if (linked) expect(files.some((f) => f.name === 'report_link_simple.json')).toBe(false)
  })

  it('total global plafonné', async () => {
    const out = join(tmp, 'out2')
    mkdirSync(out)
    writeFileSync(join(out, 'a.txt'), 'x'.repeat(600))
    writeFileSync(join(out, 'b.txt'), 'x'.repeat(600))
    const files = await collectOutputFiles(out, [{ pattern: '*.txt', maxBytes: 1000, maxFiles: 5 }], 1000)
    expect(files).toHaveLength(1)
  })

  it('image d’entrée : nom fixe, extension issue des octets, jamais écrasée', async () => {
    const file = await writeInputImage(tmp, new Uint8Array([1, 2, 3]), 'png')
    expect(file).toBe(join(tmp, 'input.png'))
    await expect(writeInputImage(tmp, new Uint8Array([1]), 'png')).rejects.toThrow()
  })
})

// ─── État, commande, environnement ─────────────────────────────────

describe('état d’installation', () => {
  const sherlock = entry('sherlock')
  const opts = { dirExists: true, exeExists: true, platform: 'win32-x64' as const }
  const state: AddonState = {
    id: 'sherlock',
    version: sherlock.version,
    installType: 'pip',
    digest: sherlock.install.type === 'pip' ? sherlock.install.lockSha256 : '',
    platform: 'win32-x64',
    installedAt: 'x'
  }
  const ready = { ...sherlock, install: { ...sherlock.install, lockSha256: 'c'.repeat(64) } } as AddonCatalogEntry

  it('absent / broken / outdated / installed', () => {
    expect(addonInstallState(sherlock, null, { ...opts, dirExists: false })).toBe('absent')
    expect(addonInstallState(sherlock, null, opts)).toBe('broken')
    expect(addonInstallState(sherlock, 'corrupt', opts)).toBe('broken')
    expect(addonInstallState(ready, { ...state, digest: 'c'.repeat(64) }, { ...opts, exeExists: false })).toBe('broken')
    expect(addonInstallState(ready, { ...state, digest: 'c'.repeat(64) }, opts)).toBe('installed')
    expect(addonInstallState(ready, { ...state, digest: 'd'.repeat(64) }, opts)).toBe('outdated')
    expect(addonInstallState(ready, { ...state, digest: 'c'.repeat(64), version: '0.0.1' }, opts)).toBe('outdated')
    expect(addonInstallState(ready, { ...state, id: 'maigret', digest: 'c'.repeat(64) }, opts)).toBe('broken')
  })

  it('addon.json : aller-retour, fichier corrompu', async () => {
    const file = join(tmp, 'addon.json')
    expect(await readAddonState(file)).toBeNull()
    await writeAddonState(file, state)
    expect(await readAddonState(file)).toEqual(state)
    writeFileSync(file, '{"id": 3}')
    expect(await readAddonState(file)).toBe('corrupt')
  })

  it('exécutable : un lien pendant (Python de base désinstallé) n’est PAS un exécutable présent', async () => {
    const exe = join(tmp, 'python')
    expect(await executableExists(exe)).toBe(false)
    writeFileSync(exe, '')
    expect(await executableExists(exe)).toBe(true)
    // Un dossier du même nom n'est pas un exécutable.
    mkdirSync(join(tmp, 'dir'))
    expect(await executableExists(join(tmp, 'dir'))).toBe(false)
    const base = join(tmp, 'python-systeme')
    const link = join(tmp, 'venv-python')
    writeFileSync(base, '')
    try {
      symlinkSync(base, link)
    } catch {
      return // création de lien non autorisée (Windows sans mode développeur) : cas sauté
    }
    expect(await executableExists(link)).toBe(true)
    rmSync(base)
    // lstat voit encore le lien ; stat (suivi) ne trouve plus rien → « broken ».
    expect(await pathExists(link)).toBe(true)
    expect(await executableExists(link)).toBe(false)
  })
})

describe('commande et environnement', () => {
  const paths = addonPaths('/u', 'sherlock')
  it('pip : python du venv + préfixe -I -X utf8', () => {
    const cmd = addonCommand(entry('sherlock'), paths, 'linux', 'linux-x64')
    expect(cmd?.preArgs).toEqual(['-I', '-X', 'utf8', '-m', 'sherlock_project'])
    expect(cmd?.exe.replace(/\\/g, '/')).toBe('/u/addons/sherlock/venv/bin/python')
    expect(cmd?.mustExist).toBe(cmd?.exe)
  })

  it('binaire : exécutable sous bin/, lanceur perl, plateforme non prise en charge', () => {
    const sub = entry('subfinder')
    const win = addonCommand(sub, addonPaths('C:\\U', 'subfinder'), 'win32', 'win32-x64')
    expect(win?.exe.replace(/\\/g, '/')).toBe('C:/U/addons/subfinder/bin/subfinder.exe')
    expect(win?.preArgs).toEqual([])
    expect(addonCommand(sub, addonPaths('/u', 'subfinder'), 'linux', null)).toBeNull()
    const exif = addonCommand(entry('exiftool'), addonPaths('/u', 'exiftool'), 'linux', 'linux-x64')
    expect(exif?.exe).toBe('perl')
    expect(exif?.preArgs[0].replace(/\\/g, '/')).toMatch(/\/bin\/Image-ExifTool-[^/]+\/exiftool$/)
    const evil = { ...sub, install: { ...sub.install, assets: { 'linux-x64': { url: '', sha256: '', archive: 'zip', exe: '../../x' } } } } as AddonCatalogEntry
    expect(addonCommand(evil, addonPaths('/u', 'subfinder'), 'linux', 'linux-x64')).toBeNull()
  })

  it('environnement : minimal + HOME isolé (secrets non hérités)', () => {
    const base = { PATH: '/bin', SECRET_TOKEN: 'x', GITHUB_TOKEN: 'y', UserProfile: 'C:\\Users\\me', APPDATA: 'C:\\A' }
    const winEnv = addonRunEnv(base, 'C:\\h', 'win32')
    expect(winEnv['SECRET_TOKEN']).toBeUndefined()
    expect(winEnv['GITHUB_TOKEN']).toBeUndefined()
    expect(winEnv['USERPROFILE']).toBe('C:\\h')
    expect(winEnv['UserProfile']).toBeUndefined()
    expect(winEnv['APPDATA']).toBe('C:\\h\\AppData\\Roaming')
    expect(winEnv['HOME']).toBe('C:\\h')
    const linEnv = addonRunEnv({ PATH: '/bin', HOME: '/home/me' }, '/h', 'linux')
    expect(linEnv['HOME']).toBe('/h')
    expect(linEnv['XDG_CONFIG_HOME']).toBe('/h/.config')
    expect(linEnv['PATH']).toBe('/bin')
  })

  it('pip : dossier du venv EN TÊTE du PATH (un « pip » lancé par l’outil vise le venv)', () => {
    const lin = addonCommand(entry('holehe'), addonPaths('/u', 'holehe'), 'linux', 'linux-x64')
    expect(lin?.pathFirst?.replace(/\\/g, '/')).toBe('/u/addons/holehe/venv/bin')
    expect(addonRunEnv({ PATH: '/usr/bin' }, '/h', 'linux', lin?.pathFirst ?? null)['PATH'].replace(/\\/g, '/')).toBe(
      '/u/addons/holehe/venv/bin:/usr/bin'
    )
    const win = addonCommand(entry('holehe'), addonPaths('C:\\U', 'holehe'), 'win32', 'win32-x64')
    const env = addonRunEnv({ Path: 'C:\\Windows' }, 'C:\\h', 'win32', win?.pathFirst ?? null)
    expect(env['Path'].replace(/\\/g, '/')).toBe('C:/U/addons/holehe/venv/Scripts;C:/Windows')
    expect(env['PATH']).toBeUndefined()
    expect(addonRunEnv({}, '/h', 'linux', '/v/bin')['PATH']).toBe('/v/bin')
    // Binaire : PATH inchangé.
    expect(addonCommand(entry('subfinder'), addonPaths('/u', 'subfinder'), 'linux', 'linux-x64')?.pathFirst).toBeNull()
  })

  it('holehe : lanceur fixe, jamais holehe.core:main', () => {
    const cmd = addonCommand(entry('holehe'), addonPaths('/u', 'holehe'), 'linux', 'linux-x64')
    expect(cmd?.preArgs.slice(0, 4)).toEqual(['-I', '-X', 'utf8', '-c'])
    expect(cmd?.preArgs[4]).toContain('core.check_update=None')
    expect(cmd?.preArgs.join(' ')).not.toContain('from holehe.core import main')
  })

  it('erreurs pip classées', () => {
    expect(classifyPipError('ERROR: THESE PACKAGES DO NOT MATCH THE HASHES FROM THE REQUIREMENTS FILE.')).toBe('hash-mismatch')
    expect(classifyPipError('ERROR: No matching distribution found for aiohttp==3.9.0')).toBe('no-wheel')
    expect(classifyPipError('OSError: [WinError 206] The filename or extension is too long')).toBe('long-path')
    expect(classifyPipError('boom')).toBe('failed')
  })

  it('venv sans ensurepip (Debian/Ubuntu sans python3-venv) : indication apt, paquet repris de la sortie', () => {
    const debian = [
      'The virtual environment was not created successfully because ensurepip is not',
      'available.  On Debian/Ubuntu systems, you need to install the python3-venv',
      'package using the following command.',
      '',
      '    apt install python3.12-venv',
      ''
    ].join('\n')
    expect(venvFailureHint(debian)).toBe('ensurepip / venv : sudo apt install python3.12-venv')
    expect(venvFailureHint('Error: No module named ensurepip')).toBe('ensurepip / venv : sudo apt install python3-venv')
    expect(venvFailureHint('Error: [Errno 13] Permission denied')).toBeNull()
    // Échec ordinaire (Windows compris) : la commande citée contient « ensurepip », sans plus.
    expect(
      venvFailureHint(
        "Error: Command '['C:\\x\\venv\\Scripts\\python.exe', '-m', 'ensurepip', '--upgrade', '--default-pip']' returned non-zero exit status 1."
      )
    ).toBeNull()
    expect(venvFailureHint("/usr/bin/python3: No module named venv")).toBe('ensurepip / venv : sudo apt install python3-venv')
    expect(venvFailureHint('')).toBeNull()
  })

  it('exécution impossible faute d’installation utilisable → réinstallation suggérée', () => {
    const r = (o: Partial<{ spawnError: string | null; code: number | null; stderr: string }>) => ({
      spawnError: null,
      code: 0,
      stderr: '',
      ...o
    })
    expect(addonNeedsReinstall(r({ spawnError: 'spawn /u/addons/x/venv/bin/python ENOENT', code: null }), true)).toBe(true)
    // Lanceur de venv Windows dont le Python de base a disparu (code 103).
    expect(addonNeedsReinstall(r({ code: 103, stderr: "No Python at 'C:\\Python314\\python.exe'\r\n" }), true)).toBe(true)
    // Interpréteur du système (perl) absent : réinstaller l'add-on n'y change rien.
    expect(addonNeedsReinstall(r({ spawnError: 'spawn perl ENOENT', code: null }), false)).toBe(false)
    expect(addonNeedsReinstall(r({ spawnError: 'spawn EACCES', code: null }), true)).toBe(false)
    expect(addonNeedsReinstall(r({ code: 1, stderr: 'Traceback…\nKeyError: boom\n' }), true)).toBe(false)
    expect(addonNeedsReinstall(r({ code: 0, stderr: 'No Python at x' }), true)).toBe(false)
  })

  it('dirSize compte les fichiers sans suivre les liens', async () => {
    mkdirSync(join(tmp, 'd', 'e'), { recursive: true })
    writeFileSync(join(tmp, 'd', 'a'), 'x'.repeat(10))
    writeFileSync(join(tmp, 'd', 'e', 'b'), 'x'.repeat(5))
    writeFileSync(join(tmp, 'outside'), 'x'.repeat(1000))
    try {
      symlinkSync(join(tmp, 'outside'), join(tmp, 'd', 'link'))
    } catch {
      // liens non autorisés : ignoré
    }
    expect(await dirSize(join(tmp, 'd'))).toBe(15)
  })
})

describe('HOME par exécution et fichiers fixes (ephemeralHome / homeFiles)', () => {
  it('addonRunHome : <workDir>/home pour theHarvester, HOME persistant pour les autres', () => {
    const paths = addonPaths(tmp, 'x')
    expect(addonRunHome(entry('theharvester'), paths, join(tmp, 'w'))).toBe(join(tmp, 'w', 'home'))
    expect(addonRunHome(entry('maigret'), paths, join(tmp, 'w'))).toBe(paths.home)
  })

  it('écrit les fichiers du catalogue sous le HOME, création exclusive', async () => {
    const home = join(tmp, 'home')
    mkdirSync(home)
    await writeAddonHomeFiles(home, entry('theharvester').homeFiles)
    expect(readFileSync(join(home, '.theHarvester', 'proxies.yaml'), 'utf8')).toBe('http: []\nsocks5: []\n')
    expect(readFileSync(join(home, '.theHarvester', 'api-keys.yaml'), 'utf8')).toMatch(/^apikeys:\n/)
    // Déjà présent (HOME non neuf) : refus, rien n'est écrasé.
    writeFileSync(join(home, '.theHarvester', 'proxies.yaml'), 'http:\n  - 10.0.0.1:8080\n')
    await expect(writeAddonHomeFiles(home, [{ path: '.theHarvester/proxies.yaml', text: 'x' }])).rejects.toThrow()
    expect(readFileSync(join(home, '.theHarvester', 'proxies.yaml'), 'utf8')).toBe('http:\n  - 10.0.0.1:8080\n')
    await writeAddonHomeFiles(home, undefined)
  })

  it('chemin hors du HOME ou contenu NUL : refus avant toute écriture', async () => {
    const home = join(tmp, 'home')
    mkdirSync(home)
    for (const path of ['../evil', '/etc/x', 'a\\..\\..\\b', 'C:/x']) {
      await expect(writeAddonHomeFiles(home, [{ path, text: 'x' }])).rejects.toThrow('home-file-path')
    }
    await expect(writeAddonHomeFiles(home, [{ path: 'a', text: `x${String.fromCharCode(0)}` }])).rejects.toThrow(
      'home-file-text'
    )
    expect(readdirSync(home)).toEqual([])
    expect(existsSync(join(tmp, 'evil'))).toBe(false)
  })
})

describe('restes d’installations / d’exécutions interrompues', () => {
  const base = (keep: Set<string> = new Set()): SweepOptions => ({
    keep,
    selfPid: 1000,
    isAlive: (pid) => pid === 2000,
    now: Date.now(),
    unmarkedMinAgeMs: 60_000
  })
  const mk = (dir: string, pid?: number): string => {
    mkdirSync(dir, { recursive: true })
    if (pid !== undefined) writeFileSync(join(dir, OWNER_MARKER), String(pid))
    writeFileSync(join(dir, 'f'), 'x')
    return dir
  }

  it('addons : .old-* toujours, .staging-* de ce processus (hors keep) ou d’un processus mort', async () => {
    const root = join(tmp, 'addons')
    mk(join(root, 'maigret.old-0011aabb'))
    mk(join(root, 'maigret.old-0011aabc'), 1000) // ce processus
    mk(join(root, 'maigret.old-0011aabd'), 3000) // processus disparu
    const otherOld = mk(join(root, 'maigret.old-0011aabe'), 2000) // autre instance vivante : jamais
    mk(join(root, 'maigret.staging-00000001'), 1000)
    const live = mk(join(root, 'maigret.staging-00000002'), 1000)
    mk(join(root, 'sherlock.staging-00000003'), 3000) // processus disparu
    mk(join(root, 'sherlock.staging-00000004'), 2000) // autre instance vivante
    mk(join(root, 'sherlock.staging-00000005')) // sans marqueur, récent
    mk(join(root, 'maigret')) // dossier final : jamais
    mk(join(root, 'notes.staging-xyz')) // nom hors format : jamais
    const removed = await sweepAddonLeftovers(root, base(new Set([live])))
    expect(removed.sort()).toEqual([
      'maigret.old-0011aabb',
      'maigret.old-0011aabc',
      'maigret.old-0011aabd',
      'maigret.staging-00000001',
      'sherlock.staging-00000003'
    ])
    expect(existsSync(join(otherOld, 'f'))).toBe(true)
    rmSync(otherOld, { recursive: true })
    expect(readdirSync(root).sort()).toEqual([
      'maigret',
      'maigret.staging-00000002',
      'notes.staging-xyz',
      'sherlock.staging-00000004',
      'sherlock.staging-00000005'
    ])
    // Sans marqueur mais ancien → supprimé ; filtre par id.
    expect(await sweepAddonLeftovers(root, { ...base(new Set([live])), now: Date.now() + 120_000, id: 'maigret' })).toEqual([])
    expect(await sweepAddonLeftovers(root, { ...base(new Set([live])), now: Date.now() + 120_000, id: 'sherlock' })).toEqual([
      'sherlock.staging-00000005'
    ])
  })

  it('dossiers de travail cosint-addon-* : même règle, rien d’autre n’est touché', async () => {
    mk(join(tmp, 'cosint-addon-AAAAAA'), 1000)
    mk(join(tmp, 'cosint-addon-BBBBBB'), 2000)
    mk(join(tmp, 'cosint-addon-CCCCCC'), 3000)
    mk(join(tmp, 'cosint-addon-tooLongName'), 3000)
    mk(join(tmp, 'other-AAAAAA'), 3000)
    expect((await sweepWorkDirs(tmp, base())).sort()).toEqual(['cosint-addon-AAAAAA', 'cosint-addon-CCCCCC'])
    expect(readdirSync(tmp).sort()).toEqual(['cosint-addon-BBBBBB', 'cosint-addon-tooLongName', 'other-AAAAAA'])
  })

  it('isProcessAlive : ce processus oui, pid invalide non', () => {
    expect(isProcessAlive(process.pid)).toBe(true)
    expect(isProcessAlive(0)).toBe(false)
    expect(isProcessAlive(-1)).toBe(false)
    expect(isProcessAlive(Number.NaN)).toBe(false)
  })
})

// ─── Outils communs des analyseurs ─────────────────────────────────

describe('parseUtil (analyseurs)', () => {
  it('CSV RFC 4180 : BOM, CRLF, guillemets, séparateurs et sauts de ligne cités, __proto__', () => {
    const rows = parseCsvObjects('\ufeffName,URL,__proto__\r\n"A, inc","https://a/""x""\nnext",1\r\nB,https://b,2\r\n')
    expect(rows).toHaveLength(2)
    expect(rows[0].get('name')).toBe('A, inc')
    expect(rows[0].get('url')).toBe('https://a/"x"\nnext')
    expect(rows[1].get('__proto__')).toBe('2')
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })

  it('collecteur : plafond, doublons, URL non http écartée pour les champs d’URL', () => {
    const c = findingCollector(2)
    expect(c.add({ site: 's', url: 'javascript:x', field: 'profile_url', value: 'javascript:x', confidence: 1 })).toBe(true)
    expect(c.add({ site: 's', url: '', field: 'username', value: 'a', confidence: 2 })).toBe(true)
    expect(c.add({ site: 's', url: '', field: 'username', value: 'a', confidence: 2 })).toBe(true)
    expect(c.add({ site: 's', url: 'https://x', field: 'profile_url', value: 'https://x/', confidence: 0.5 })).toBe(false)
    expect(c.list).toHaveLength(2)
    expect(c.list[0].confidence).toBe(1)
    expect(c.full()).toBe(true)
  })
})

// ─── Passage complet avec un outil factice (node) ──────────────────

describe('chaîne complète : outil factice → fichiers de sortie → analyseur → rapport', () => {
  it('cwd = outDir, sortie relue, rapport validé', async () => {
    const outDir = join(tmp, 'out')
    mkdirSync(outDir)
    const tool = join(tmp, 'tool.cjs')
    writeFileSync(
      tool,
      [
        "const fs = require('fs')",
        "const target = process.argv[process.argv.indexOf('--') + 1]",
        "fs.writeFileSync('result.csv', 'name,url\\nGitHub,https://github.com/' + target + '\\nEvil,javascript:alert(1)\\n')",
        "process.stderr.write('progress line\\n')"
      ].join('\n')
    )
    const res = await runCli(process.execPath, [tool], ['--json', '--', '-alice'], {
      cwd: outDir,
      env: minimalEnv(process.env),
      timeoutMs: 15_000,
      maxStdoutBytes: 1024 * 1024
    })
    expect(res.code).toBe(0)
    const files = await collectOutputFiles(outDir, [{ pattern: '*.csv', maxBytes: 4096, maxFiles: 1 }])
    expect(files).toHaveLength(1)
    const collector = findingCollector(10)
    for (const row of parseCsvObjects(files[0].text)) {
      const url = row.get('url') ?? ''
      collector.add({ site: row.get('name') ?? '', url, field: 'profile_url', value: url, confidence: 0.5 })
    }
    const sherlock = entry('sherlock')
    const report = buildAddonReport(sherlock, {
      runId: 'r',
      target: '-alice',
      kind: 'username',
      durationS: 1,
      exitOk: true,
      fetchedAt: 'now',
      result: { findings: collector.list }
    })
    expect(report?.outcomes[0].findings).toHaveLength(1)
    expect(report?.outcomes[0].findings[0]).toMatchObject({
      site: 'GitHub',
      url: 'https://github.com/-alice',
      field: 'profile_url'
    })
  })
})

// ─── Rappel « adresse IP / VPN » dans les dialogues natifs ─────────

describe('dialogues natifs : ligne « adresse IP / VPN » (opsecNotice)', () => {
  const LINE = {
    fr: 'Part de votre adresse IP : chaque service interrogé peut l’enregistrer. Enquête sensible ou à risque : activez un VPN avant de lancer. COSINT n’anonymise rien.',
    en: 'Leaves from your own IP address: every service contacted can log it. Sensitive or at-risk investigation: turn on a VPN first. COSINT does not anonymise anything.',
    pl: 'Wychodzi z Twojego adresu IP: każda odpytywana usługa może go zapisać. Dochodzenie wrażliwe lub ryzykowne: najpierw włącz VPN. COSINT niczego nie anonimizuje.'
  } as const
  // Les deux phrases du dialogue de la fenêtre (fin de `modules.opsec.body3`) reprises par
  // la confirmation d'exécution d'un add-on intrusif, qui est son SEUL rappel.
  const VPN = {
    fr: 'Il faut un VPN qui couvre tout l’ordinateur : une extension de navigateur ne protège pas COSINT. Un VPN masque votre adresse IP ; il ne masque pas la valeur recherchée aux services interrogés.',
    en: 'It must be a VPN that covers the whole computer: a browser extension does not protect COSINT. A VPN hides your IP address; it does not hide the searched value from the services contacted.',
    pl: 'Musi to być VPN obejmujący cały komputer: rozszerzenie przeglądarki nie chroni COSINT. VPN ukrywa Twój adres IP; nie ukrywa wyszukiwanej wartości przed odpytywanymi usługami.'
  } as const
  const LANGS = ['fr', 'en', 'pl'] as const
  const state = { userData: '' }
  const runs = new Map<string, AbortController>()
  const sender = {
    isDestroyed: () => false,
    send: () => undefined,
    once: () => undefined,
    removeListener: () => undefined
  } as unknown as Electron.WebContents

  beforeAll(() => {
    setupAddons({
      getUserData: () => state.userData,
      getLocksDir: () => join(__dirname, '..', 'addons', 'locks'),
      isNetworkAllowed: () => net.budget === null || net.budget-- > 0,
      isQuitting: () => false,
      runs,
      maxConcurrentRuns: 4,
      findSystemPython: async () => ({ ok: false, problem: 'python-missing' })
    })
  })

  beforeEach(() => {
    state.userData = join(tmp, 'userData')
    mkdirSync(state.userData)
    box.calls.length = 0
    box.answer = { response: 0, checkboxChecked: true }
  })

  it('texte pur : ligne ajoutée EN FIN de détail pour un add-on signalé, absente pour ExifTool (fr, en, pl)', () => {
    for (const lang of LANGS) {
      for (const e of ADDON_CATALOG) {
        const consent = addonConsentDetail(e, lang)
        const run = addonRunConfirmDetail(e, lang)
        // L'avis lui-même n'est jamais modifié (il entre dans la clé de consentement).
        expect(consent.startsWith(e.notice[lang])).toBe(true)
        expect(run.startsWith(`${e.contacts[lang]}\n\n${e.notice[lang]}`)).toBe(true)
        if (e.opsecNotice) {
          expect(consent.endsWith(`\n\n${LINE[lang]}`), `${e.id}/${lang}`).toBe(true)
          // Confirmation d'exécution : la ligne permanente PUIS les deux phrases sur le VPN.
          expect(run, `${e.id}/${lang}`).toBe(
            `${e.contacts[lang]}\n\n${e.notice[lang]}\n\n${LINE[lang]}\n\n${VPN[lang]}`
          )
          // Le consentement (dialogue d'installation) garde la seule ligne permanente.
          expect(consent).not.toContain(VPN[lang])
        } else {
          expect(e.id).toBe('exiftool')
          for (const l of LANGS) {
            expect(consent).not.toContain(LINE[l])
            expect(run).not.toContain(LINE[l])
            expect(run).not.toContain(VPN[l])
          }
          expect(consent).not.toContain('VPN')
          expect(run).toBe(`${e.contacts[lang]}\n\n${e.notice[lang]}`)
        }
      }
    }
    // Une seule fois, jamais en double.
    expect(addonConsentDetail(entry('sherlock'), 'fr').split(LINE.fr)).toHaveLength(2)
    expect(addonRunConfirmDetail(entry('holehe'), 'fr').split(VPN.fr)).toHaveLength(2)
    // Valeur non booléenne (entrée hostile) : pas de ligne.
    const odd = { ...entry('sherlock'), opsecNotice: 'true' } as unknown as AddonCatalogEntry
    expect(addonConsentDetail(odd, 'fr')).not.toContain(LINE.fr)
    expect(addonRunConfirmDetail(odd, 'fr')).not.toContain(VPN.fr)
  })

  // Holehe (intrusif) ne passe jamais par le dialogue de la fenêtre : sa confirmation native
  // doit donc dire ELLE-MÊME qu'un VPN masque l'adresse IP et pas la valeur recherchée, et
  // qu'il doit couvrir tout l'ordinateur. Même texte que la fin de `modules.opsec.body3`.
  it('confirmation d’un add-on intrusif : les deux phrases sur le VPN, identiques à la fin de modules.opsec.body3', () => {
    const I18N_BODY: Record<(typeof LANGS)[number], Record<string, string>> = { fr: i18nFr, en: i18nEn, pl: i18nPl }
    const holehe = entry('holehe')
    expect(holehe.risk).toBe('intrusive')
    expect(holehe.opsecNotice).toBe(true)
    for (const lang of LANGS) {
      const body3 = I18N_BODY[lang]['modules.opsec.body3']
      expect(typeof body3, lang).toBe('string')
      expect(body3.endsWith(VPN[lang]), lang).toBe(true)
      const detail = addonRunConfirmDetail(holehe, lang)
      expect(detail.endsWith(`\n\n${VPN[lang]}`), lang).toBe(true)
      expect(detail).toContain(LINE[lang])
      expect(VPN[lang]).not.toContain("'")
      expect(VPN[lang].match(/VPN/g)?.length).toBeGreaterThanOrEqual(2)
    }
    expect(VPN.fr).toContain('tout l’ordinateur')
    expect(VPN.fr).toContain('il ne masque pas la valeur recherchée')
  })

  // Le main ne lit pas l'i18n du renderer : le texte est recopié dans TEXT. Dès que la clé
  // `modules.opsec.line` existe dans les trois fichiers i18n, elle doit rester identique au
  // texte des dialogues natifs (même phrase au Market et ici). Tant qu'elle n'existe pas, le
  // cas est IGNORÉ (visible dans le rapport) plutôt que réussi à vide.
  const I18N: Record<(typeof LANGS)[number], Record<string, string>> = { fr: i18nFr, en: i18nEn, pl: i18nPl }
  const i18nHasLine = LANGS.every((l) => typeof I18N[l]['modules.opsec.line'] === 'string')
  it.skipIf(!i18nHasLine)('même texte que la clé i18n modules.opsec.line (fr, en, pl)', () => {
    for (const lang of LANGS) {
      expect(I18N[lang]['modules.opsec.line'], lang).toBe(LINE[lang])
      expect(addonConsentDetail(entry('sherlock'), lang).endsWith(I18N[lang]['modules.opsec.line'])).toBe(true)
    }
  })

  it('texte : apostrophe typographique en français, aucune apostrophe droite, « VPN » dans les 3 langues', () => {
    expect(LINE.fr).toContain('l’enregistrer')
    expect(LINE.fr).toContain('n’anonymise')
    for (const lang of LANGS) {
      expect(LINE[lang]).not.toContain("'")
      expect(LINE[lang]).toContain('VPN')
      expect(LINE[lang]).toContain('COSINT')
    }
  })

  it('confirmation intrusive acceptée avec « ne plus demander » : même détail, puis plus de dialogue ; le retrait du consentement la rétablit', async () => {
    const holehe = entry('holehe')
    const paths = addonPaths(state.userData, 'holehe')
    const cmd = addonCommand(holehe, paths, process.platform, null)
    if (!cmd) throw new Error('commande Holehe')
    mkdirSync(dirname(cmd.mustExist), { recursive: true })
    writeFileSync(cmd.mustExist, '')
    await writeAddonState(paths.stateFile, {
      id: 'holehe',
      version: holehe.version,
      installType: 'pip',
      digest: expectedDigest(holehe, null) ?? '',
      platform: null,
      installedAt: new Date().toISOString()
    })
    expect(await setAddonConsent(sender, 'holehe', true, 'en')).toEqual({ consent: true })
    // Réseau refusé au contrôle qui SUIT le dialogue : rien n'est jamais lancé dans ce test.
    net.budget = 1
    box.calls.length = 0
    box.answer = { response: 0, checkboxChecked: true }
    try {
      expect(await runAddonText(sender, { id: 'holehe', target: 'personne@example.org', kind: 'email', lang: 'en' })).toEqual({
        error: 'network-disabled'
      })
      expect(box.calls).toHaveLength(1)
      expect(String(box.calls[0].detail)).toBe(addonRunConfirmDetail(holehe, 'en'))
      expect(String(box.calls[0].detail)).toContain(LINE.en)
      expect(String(box.calls[0].detail)).toContain(VPN.en)
      // « Ne plus demander » coché : la confirmation (et donc la ligne) n'est plus montrée
      // pendant la session, 12 heures au plus (voir le cas suivant).
      box.calls.length = 0
      net.budget = 1
      expect(await runAddonText(sender, { id: 'holehe', target: 'personne@example.org', kind: 'email', lang: 'en' })).toEqual({
        error: 'network-disabled'
      })
      expect(box.calls).toHaveLength(0)
      // Consentement retiré puis redonné : la confirmation revient, avec la ligne.
      net.budget = null
      expect(await setAddonConsent(sender, 'holehe', false, 'en')).toEqual({ consent: false })
      expect(await setAddonConsent(sender, 'holehe', true, 'en')).toEqual({ consent: true })
      box.calls.length = 0
      box.answer = { response: 1, checkboxChecked: false }
      expect(await runAddonText(sender, { id: 'holehe', target: 'personne@example.org', kind: 'email', lang: 'en' })).toEqual({
        error: 'declined'
      })
      expect(box.calls).toHaveLength(1)
      expect(String(box.calls[0].detail)).toContain(LINE.en)
    } finally {
      net.budget = null
    }
    expect(runs.size).toBe(0)
  })

  it('dialogue de consentement réel : ligne présente (Sherlock, Holehe), absente (ExifTool), dans les 3 langues', async () => {
    for (const lang of LANGS) {
      for (const id of ['sherlock', 'holehe', 'exiftool']) {
        box.calls.length = 0
        expect(await setAddonConsent(sender, id, true, lang)).toEqual({ consent: true })
        expect(box.calls).toHaveLength(1)
        const detail = String(box.calls[0].detail)
        expect(detail).toBe(addonConsentDetail(entry(id), lang))
        expect(detail.includes(LINE[lang]), `${id}/${lang}`).toBe(id !== 'exiftool')
        // Consentement retiré : le dialogue est redemandé dans la langue suivante.
        expect(await setAddonConsent(sender, id, false, lang)).toEqual({ consent: false })
      }
    }
  })

  it('confirmation d’exécution réelle d’un add-on intrusif (Holehe) : ligne présente dans les 3 langues', async () => {
    const holehe = entry('holehe')
    const paths = addonPaths(state.userData, 'holehe')
    const cmd = addonCommand(holehe, paths, process.platform, null)
    if (!cmd) throw new Error('commande Holehe')
    mkdirSync(dirname(cmd.mustExist), { recursive: true })
    writeFileSync(cmd.mustExist, '')
    await writeAddonState(paths.stateFile, {
      id: 'holehe',
      version: holehe.version,
      installType: 'pip',
      digest: expectedDigest(holehe, null) ?? '',
      platform: null,
      installedAt: new Date().toISOString()
    })
    expect(await setAddonConsent(sender, 'holehe', true, 'fr')).toEqual({ consent: true })
    for (const lang of LANGS) {
      box.calls.length = 0
      // Refusé : rien n'est lancé (aucun processus, aucune requête dans ce test).
      box.answer = { response: 1, checkboxChecked: false }
      const res = await runAddonText(sender, { id: 'holehe', target: 'personne@example.org', kind: 'email', lang })
      expect(res).toEqual({ error: 'declined' })
      expect(box.calls).toHaveLength(1)
      const detail = String(box.calls[0].detail)
      expect(detail).toBe(addonRunConfirmDetail(holehe, lang))
      expect(detail.endsWith(`\n\n${LINE[lang]}\n\n${VPN[lang]}`)).toBe(true)
      expect(String(box.calls[0].checkboxLabel).length).toBeGreaterThan(0)
      // La case dit sa durée réelle : 12 heures au plus.
      expect(String(box.calls[0].checkboxLabel)).toContain('12')
    }
    expect(runs.size).toBe(0)
  })

  // Décision du propriétaire : le rappel revient « au plus une fois toutes les 12 heures ».
  // Un add-on intrusif n'a QUE sa confirmation native : « ne plus demander » ne peut donc
  // pas la faire taire jusqu'à la fermeture d'une application laissée ouverte des jours.
  it('« ne plus demander » d’un add-on intrusif expire au bout de 12 heures (horloge injectée)', async () => {
    const HOUR = 60 * 60 * 1000
    const holehe = entry('holehe')
    const paths = addonPaths(state.userData, 'holehe')
    const cmd = addonCommand(holehe, paths, process.platform, null)
    if (!cmd) throw new Error('commande Holehe')
    mkdirSync(dirname(cmd.mustExist), { recursive: true })
    writeFileSync(cmd.mustExist, '')
    await writeAddonState(paths.stateFile, {
      id: 'holehe',
      version: holehe.version,
      installType: 'pip',
      digest: expectedDigest(holehe, null) ?? '',
      platform: null,
      installedAt: new Date().toISOString()
    })
    // Consentement repris de zéro : la case d'un cas précédent est oubliée avec lui.
    expect(await setAddonConsent(sender, 'holehe', false, 'fr')).toEqual({ consent: false })
    box.answer = { response: 0, checkboxChecked: true }
    expect(await setAddonConsent(sender, 'holehe', true, 'fr')).toEqual({ consent: true })
    const start = 1_800_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
    /** Lance Holehe (réseau refusé juste après le dialogue : rien ne part) ; rend le nombre de dialogues. */
    const attempt = async (): Promise<number> => {
      box.calls.length = 0
      net.budget = 1
      expect(await runAddonText(sender, { id: 'holehe', target: 'personne@example.org', kind: 'email', lang: 'fr' })).toEqual({
        error: 'network-disabled'
      })
      return box.calls.length
    }
    try {
      // Première exécution : confirmation, case cochée.
      expect(await attempt()).toBe(1)
      // 11 h 59 plus tard : toujours silencieux.
      clock.mockReturnValue(start + 12 * HOUR - 60_000)
      expect(await attempt()).toBe(0)
      // 12 heures après la case : la confirmation revient, avec le rappel complet.
      clock.mockReturnValue(start + 12 * HOUR)
      expect(await attempt()).toBe(1)
      expect(String(box.calls[0].detail)).toContain(LINE.fr)
      expect(String(box.calls[0].detail)).toContain(VPN.fr)
      // Case cochée de nouveau à cet instant : 12 heures de plus, pas davantage.
      clock.mockReturnValue(start + 23 * HOUR)
      expect(await attempt()).toBe(0)
      clock.mockReturnValue(start + 24 * HOUR)
      expect(await attempt()).toBe(1)
      // Horloge reculée avant l'instant de la case : la confirmation revient aussi.
      clock.mockReturnValue(start + 24 * HOUR - 5 * HOUR)
      expect(await attempt()).toBe(1)
      // Confirmation acceptée SANS cocher la case : redemandée à l'exécution suivante.
      box.answer = { response: 0, checkboxChecked: false }
      clock.mockReturnValue(start + 40 * HOUR)
      expect(await attempt()).toBe(1)
      expect(await attempt()).toBe(1)
    } finally {
      clock.mockRestore()
      net.budget = null
      box.answer = { response: 0, checkboxChecked: true }
    }
    expect(runs.size).toBe(0)
  })
})
