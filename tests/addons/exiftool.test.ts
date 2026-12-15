/**
 * v2.0 — Add-on « exiftool » : entrée du catalogue, analyseur, fixtures.
 *
 * Fixtures (tests/fixtures/addons/exiftool/) :
 *  - gps-sample.jpg : JPEG 16×16 GÉNÉRÉ (Pillow), EXIF fictifs + GPS de la tour Eiffel ;
 *  - gps-sample.json : sortie `exiftool -j -G1 -a -n -api geolocation=1 …` attendue pour
 *    ce JPEG ; xmp-iptc.json / stripped.json / error.json : autres formes de sortie.
 *    Ces JSON sont RECONSTITUÉS d'après le code source d'ExifTool 13.61 (noms de
 *    groupes/tags, -n, Geolocation*) : l'exécution de l'outil n'était pas autorisée
 *    dans l'environnement de l'agent. À remplacer par la sortie réelle dès qu'une
 *    exécution live est possible (commande : argv de l'entrée sur gps-sample.jpg).
 *
 * Contrôle facultatif des VRAIES archives : COSINT_EXIFTOOL_ARCHIVES=<dossier> contenant
 * win.zip et lin.tar.gz (téléchargés depuis les URL de l'entrée) → empreintes + analyse
 * sûre (parseZip / parseTarGz du main) + présence de `exe`.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addonById, addonsForEntityType, buildAddonArgv, sniffImageExtension } from '@shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '@shared/addonParsers'
import { truncatedCount } from '@shared/addons/parseUtil'
import type { AddonParseResult, AddonParserInput } from '@shared/addonCatalog'
import { createHash } from 'node:crypto'
import { parseTarGz, parseZip } from '../../src/main/addonsCore'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'exiftool')
const fx = (name: string): string => readFileSync(join(FX, name), 'utf8')

const e = addonById('exiftool')!
const ctx = { target: 'Photo', kind: 'image' as const, slug: e.slug, version: e.version, maxFindings: e.maxFindings }
const input = (stdout: string, exitCode: number | null = 0): AddonParserInput => ({ files: [], stdout, stderr: '', exitCode })
const run = (stdout: string, exitCode: number | null = 0, c = ctx): AddonParseResult => runAddonParser(e, input(stdout, exitCode), c)
const values = (res: AddonParseResult, field: string): string[] => res.findings.filter((f) => f.field === field).map((f) => f.value)

describe('exiftool : entrée du catalogue', () => {
  it('épinglée, non provisoire, binaire Windows + Linux vérifiés', () => {
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('13.61')
    expect(e.input).toBe('imageBytes')
    expect(e.risk).toBe('passive')
    const install = e.install
    expect(install.type).toBe('binary')
    if (install.type !== 'binary') return
    expect(install.assets['win32-x64']).toMatchObject({
      archive: 'zip',
      exe: 'exiftool-13.61_64/exiftool(-k).exe',
      sha256: 'ab75b37515385a753aa60a58f68ffffe1ff81e43b319df9540978fb19e0580e5'
    })
    expect(install.assets['linux-x64']).toMatchObject({
      archive: 'tar.gz',
      exe: 'Image-ExifTool-13.61/exiftool',
      launcher: 'perl',
      sha256: 'df7f42c14b4f58a60bec39feae0ee9593000ee27e44920d2b0a21c6627de0baa'
    })
    for (const a of Object.values(install.assets)) expect(a.url).toMatch(/^https:\/\/sourceforge\.net\/projects\/exiftool\/files\/[^/]*13\.61[^/]*\/download$/)
    expect(install.smokeArgv).toEqual(['-ver'])
  })

  it('argv : JSON, groupes, valeurs brutes, géolocalisation hors ligne, « -- » avant le fichier', () => {
    expect(e.argv.slice(-2)).toEqual(['--', '{inputFile}'])
    for (const flag of ['-j', '-G1', '-n', '-api', 'geolocation=1']) expect(e.argv).toContain(flag)
    const argv = buildAddonArgv(e, { outDir: '/o', inputFile: '/tmp/x/in/input.jpg' })
    expect(argv?.slice(-2)).toEqual(['--', '/tmp/x/in/input.jpg'])
  })

  it('proposée sur une entité image', () => {
    expect(addonsForEntityType('image').map((x) => x.id)).toContain('exiftool')
  })

  it('le JPEG de test est reconnu par ses octets magiques', () => {
    expect(sniffImageExtension(new Uint8Array(readFileSync(join(FX, 'gps-sample.jpg'))))).toBe('jpg')
  })
})

describe('exiftool : analyseur (sortie JSON)', () => {
  it('gps-sample : position, ville, pays, auteur, appareil, dates', () => {
    const res = run(fx('gps-sample.json'))
    expect(res.status).toBe('ok')
    expect(res.findings).toContainEqual({
      site: 'ExifTool',
      url: 'https://www.openstreetmap.org/?mlat=48.8584&mlon=2.2945#map=16/48.8584/2.2945',
      field: 'location',
      value: '48.8584, 2.2945',
      confidence: 0.8
    })
    expect(values(res, 'location')).toContain('Paris, Île-de-France, France')
    expect(values(res, 'country')).toEqual(['France'])
    expect(res.findings).toContainEqual({ site: 'ExifTool', url: '', field: 'full_name', value: 'Test Photographer', confidence: 0.3 })
    expect(values(res, 'exif_make')).toEqual(['COSINT Test Camera Co.'])
    expect(values(res, 'exif_model')).toEqual(['TC-100'])
    expect(values(res, 'exif_serial_number')).toEqual(['SN-0000-TEST'])
    expect(values(res, 'exif_lens')).toEqual(['TL 18-55mm'])
    expect(values(res, 'exif_software')).toEqual(['COSINT fixture generator 1.0'])
    expect(values(res, 'exif_datetime_original')).toEqual(['2024-05-01 10:30:15'])
    expect(values(res, 'exif_modify_date')).toEqual(['2024-05-01 12:00:00'])
    expect(values(res, 'exif_copyright')).toEqual(['CC0 test fixture'])
    expect(values(res, 'exif_image_size')).toEqual(['16x16'])
    expect(values(res, 'gps_altitude')).toEqual(['35 m'])
    expect(values(res, 'geolocation_time_zone')).toEqual(['Europe/Paris'])
  })

  it('ne divulgue jamais le chemin temporaire local (SourceFile / System:*)', () => {
    for (const name of ['gps-sample.json', 'xmp-iptc.json', 'error.json', 'stripped.json']) {
      const res = run(fx(name))
      for (const f of res.findings) {
        expect(f.value).not.toMatch(/cosint-addon|AppData|input\.(jpg|png)|\/tmp\//)
      }
    }
  })

  it('xmp-iptc : hémisphère sud/ouest via Ref, personnes, e-mails, URL http(s) seule', () => {
    const res = run(fx('xmp-iptc.json'))
    expect(res.status).toBe('ok')
    expect(values(res, 'location')).toContain('-22.951916, -43.210487')
    expect(values(res, 'location')).toContain('Rio de Janeiro, RJ, Brazil')
    expect(values(res, 'country')).toEqual(['Brazil'])
    expect(values(res, 'full_name')).toEqual(['Jane Example'])
    expect(values(res, 'email').sort()).toEqual(['contact@example.org', 'jane@example.org'])
    expect(values(res, 'url')).toEqual(['https://jane.example.org/'])
    expect(res.findings.some((f) => f.value.includes('javascript:'))).toBe(false)
    expect(values(res, 'exif_serial_number')).toEqual(['XA1234567'])
    expect(values(res, 'exif_lens_serial_number')).toEqual(['0000c0ffee'])
    expect(values(res, 'exif_software')).toEqual(['Adobe Photoshop Lightroom Classic 12.4 (Windows)'])
    expect(values(res, 'exif_datetime_original')).toEqual(['2023-08-14 18:02:11'])
    expect(values(res, 'exif_create_date')).toEqual([]) // identique à la prise de vue
    expect(values(res, 'exif_offset_time')).toEqual(['-03:00'])
    expect(values(res, 'exif_keywords')).toEqual(['Rio, travel'])
    expect(values(res, 'exif_description')).toEqual(['Vista do Cristo Redentor ao entardecer']) // NUL / RLO retirés
    expect(values(res, 'exif_document_id')).toEqual(['8A1B2C3D4E5F60718293A4B5C6D7E8F9'])
    expect(values(res, 'exif_warning')).toHaveLength(1)
    expect(res.findings.some((f) => f.value.startsWith('(Binary data'))).toBe(false)
  })

  it('image sans métadonnées (réseau social) : statut empty', () => {
    const res = run(fx('stripped.json'))
    expect(res.status).toBe('empty')
    expect(values(res, 'exif_file_type')).toEqual(['PNG'])
    expect(values(res, 'location')).toEqual([])
  })

  it('erreur ExifTool (fichier corrompu, code 1) : statut error, message conservé', () => {
    const res = run(fx('error.json'), 1)
    expect(res.status).toBe('error')
    expect(res.error).toBe('File format error')
    const report = buildAddonReport(e, { runId: 'r', target: 'Photo', kind: 'image', durationS: 1, exitOk: false, fetchedAt: '', result: res })
    expect(report === null || typeof report === 'object').toBe(true)
  })

  it('rapport LookupReport valide (source addon_exiftool@13.61)', () => {
    const res = run(fx('gps-sample.json'))
    const report = buildAddonReport(e, { runId: 'r', target: 'Photo', kind: 'image', durationS: 1, exitOk: true, fetchedAt: '', result: res })
    expect(report).not.toBeNull()
    expect(JSON.stringify(report)).toContain('addon_exiftool@13.61')
  })
})

describe('exiftool : entrées hostiles', () => {
  it('vide, espaces, JSON corrompu ou tronqué, type inattendu : jamais d’exception', () => {
    for (const s of ['', '   ', '[{', '{"a":', 'null', '42', '"x"', '[]', '[1,2]', 'not json at all', fx('gps-sample.json').slice(0, 300)]) {
      const res = run(s)
      expect(res.findings).toEqual([])
      expect(res.status).toBe('error')
    }
  })

  it('BOM + CRLF acceptés', () => {
    const res = run('﻿' + fx('gps-sample.json').replace(/\n/g, '\r\n'))
    expect(res.status).toBe('ok')
    expect(values(res, 'exif_make')).toEqual(['COSINT Test Camera Co.'])
  })

  it('__proto__ / constructor ignorés, aucune pollution de prototype', () => {
    const res = run('[{"__proto__":{"polluted":1},"constructor":"x","IFD0:__proto__":"y","IFD0:Make":"Nikon"}]')
    expect(values(res, 'exif_make')).toEqual(['Nikon'])
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })

  it('coordonnées invalides ou 0,0 ignorées ; valeurs non numériques ignorées', () => {
    for (const [lat, lon] of [['0', '0'], ['91', '2'], ['48', '181'], ['"abc"', '"def"'], ['null', '1']]) {
      const res = run(`[{"Composite:GPSLatitude":${lat},"Composite:GPSLongitude":${lon},"IFD0:Make":"X"}]`)
      expect(values(res, 'location')).toEqual([])
    }
  })

  it('valeur de 100 Ko tronquée, maxFindings respecté', () => {
    const long = 'A'.repeat(100_000)
    const res = run(JSON.stringify([{ 'IFD0:Make': long, 'IFD0:Artist': long }]))
    for (const f of res.findings) expect(f.value.length).toBeLessThanOrEqual(500)
    const many: Record<string, string> = { 'XMP-dc:Creator': '' }
    const creators = Array.from({ length: 40 }, (_, i) => `Person ${i}`)
    const res2 = run(JSON.stringify([{ ...many, 'XMP-dc:Creator': creators, 'IFD0:Make': 'M', 'IFD0:Model': 'N' }]), 0, { ...ctx, maxFindings: 3 })
    expect(res2.findings).toHaveLength(3)
    // 10 créateurs (plafond de lecture) + marque + modèle = 12 résultats, 3 gardés.
    expect(truncatedCount(res2)).toBe(9)
    expect(truncatedCount(run(fx('gps-sample.json')))).toBe(0)
  })

  it('altitude sous le niveau de la mer : Composite signé préféré, sinon GPSAltitudeRef', () => {
    const alt = (tags: Record<string, unknown>): string[] => values(run(JSON.stringify([{ 'IFD0:Make': 'X', ...tags }])), 'gps_altitude')
    // Ordre réel de -n -G1 -a : GPS (non signé) AVANT Composite (signé).
    expect(alt({ 'GPS:GPSAltitudeRef': 1, 'GPS:GPSAltitude': 12.3, 'Composite:GPSAltitude': -12.3 })).toEqual(['-12.3 m'])
    // Sans Composite : le Ref du groupe GPS donne le signe.
    expect(alt({ 'GPS:GPSAltitudeRef': 1, 'GPS:GPSAltitude': 12.3 })).toEqual(['-12.3 m'])
    expect(alt({ 'GPS:GPSAltitude': 12.3, 'GPS:GPSAltitudeRef': 1 })).toEqual(['-12.3 m'])
    expect(alt({ 'GPS:GPSAltitudeRef': '1', 'GPS:GPSAltitude': '12.3' })).toEqual(['-12.3 m'])
    expect(alt({ 'GPS:GPSAltitudeRef': 'Below Sea Level', 'GPS:GPSAltitude': 12.3 })).toEqual(['-12.3 m'])
    expect(alt({ 'XMP-exif:GPSAltitudeRef': 1, 'XMP-exif:GPSAltitude': 400 })).toEqual(['-400 m'])
    // Au-dessus du niveau de la mer, ou Ref absent : valeur inchangée.
    expect(alt({ 'GPS:GPSAltitudeRef': 0, 'GPS:GPSAltitude': 12.3 })).toEqual(['12.3 m'])
    expect(alt({ 'GPS:GPSAltitudeRef': 'Above Sea Level', 'GPS:GPSAltitude': 12.3 })).toEqual(['12.3 m'])
    expect(alt({ 'GPS:GPSAltitude': 12.3 })).toEqual(['12.3 m'])
    // Composite déjà signé : jamais inversé une seconde fois.
    expect(alt({ 'GPS:GPSAltitudeRef': 1, 'Composite:GPSAltitude': -12.3 })).toEqual(['-12.3 m'])
    // Sortie sans -n (texte) : le libellé Composite, qui porte le sens, est préféré.
    expect(
      alt({ 'GPS:GPSAltitudeRef': 'Below Sea Level', 'GPS:GPSAltitude': '12.3 m', 'Composite:GPSAltitude': '12.3 m Below Sea Level' })
    ).toEqual(['12.3 m Below Sea Level'])
  })

  it('altitude de 1000 m ou plus : unité conservée', () => {
    const alt = (v: unknown): string[] => values(run(JSON.stringify([{ 'IFD0:Make': 'X', 'Composite:GPSAltitude': v }])), 'gps_altitude')
    expect(alt(35.5)).toEqual(['35.5 m'])
    expect(alt(1500.5)).toEqual(['1500.5 m'])
    expect(alt(8848)).toEqual(['8848 m'])
    expect(alt('1500.5')).toEqual(['1500.5 m'])
    expect(alt(-430.25)).toEqual(['-430.25 m'])
    expect(values(run(JSON.stringify([{ 'IFD0:Make': 'X', 'GPS:GPSAltitude': 8848, 'GPS:GPSAltitudeRef': 0 }])), 'gps_altitude')).toEqual(['8848 m'])
    // Texte non numérique (sortie sans -n) : repris tel quel.
    expect(alt('35.5 m Above Sea Level')).toEqual(['35.5 m Above Sea Level'])
  })

  it('auteur avec URL javascript: jamais émis comme URL', () => {
    const res = run('[{"IFD0:Artist":"javascript:alert(1)","XMP-iptcCore:CreatorWorkURL":"javascript:alert(1)","XMP-xmpRights:WebStatement":"file:///etc/passwd"}]')
    expect(values(res, 'url')).toEqual([])
  })

  it('beaucoup de clés : borné, sans exception', () => {
    const obj: Record<string, string> = {}
    for (let i = 0; i < 20_000; i++) obj[`XMP-x:Tag${i}`] = 'v'
    obj['IFD0:Make'] = 'Late'
    expect(() => run(JSON.stringify([obj]))).not.toThrow()
  })
})

const ARCHIVES = process.env.COSINT_EXIFTOOL_ARCHIVES
describe.skipIf(!ARCHIVES || !existsSync(ARCHIVES))('exiftool : vraies archives (COSINT_EXIFTOOL_ARCHIVES)', () => {
  const install = e.install
  const limits = { maxEntries: 20_000, maxTotalBytes: install.type === 'binary' ? install.maxExtractedBytes : 0 }
  it.each([
    ['win32-x64', 'win.zip'],
    ['linux-x64', 'lin.tar.gz']
  ] as const)('%s : sha256 épinglé, archive sûre, exe présent', (platform, file) => {
    if (install.type !== 'binary') throw new Error('binary expected')
    const asset = install.assets[platform]!
    const buf = readFileSync(join(ARCHIVES!, file))
    expect(buf.length).toBeLessThanOrEqual(install.maxDownloadBytes)
    expect(createHash('sha256').update(buf).digest('hex')).toBe(asset.sha256)
    const plan = asset.archive === 'zip' ? parseZip(buf, limits) : parseTarGz(buf, limits)
    if (!plan.ok) throw new Error(plan.reason)
    expect(plan.files.map((f) => f.path)).toContain(asset.exe)
    if (platform === 'win32-x64') {
      expect(plan.files.map((f) => f.path)).toContain('exiftool-13.61_64/exiftool_files/exiftool.pl')
      expect(plan.files.map((f) => f.path)).toContain('exiftool-13.61_64/exiftool_files/lib/Image/ExifTool/Geolocation.dat')
    } else {
      expect(plan.files.map((f) => f.path)).toContain('Image-ExifTool-13.61/lib/Image/ExifTool/Geolocation.dat')
    }
  })
})
