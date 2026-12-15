/**
 * v2.0 (lot L4, constat I10) — rapport d'erreur commun (`src/shared/errorReport.ts`) : ce qui
 * entre dans le journal local et dans « Copier le détail ». Aucune donnée de tableau, aucun
 * nom d'enquêteur, aucun chemin d'installation.
 *
 * Chaînes fixes uniquement (pas d'`os.homedir()` ni de `path.join`) : la CI tourne sous
 * Windows et sous Linux.
 */
import { describe, expect, it } from 'vitest'
import {
  describeThrown,
  MAX_ERROR_MESSAGE,
  MAX_ERROR_TOTAL,
  MAX_RAW_ERROR_TEXT,
  sanitizeRendererReport,
  scrubErrorText,
  scrubReport
} from '@shared/errorReport'

const APP_WIN = 'C:\\Users\\Jean Dupont\\AppData\\Local\\Programs\\COSINT\\resources\\app.asar'
const USER_WIN = 'C:\\Users\\Jean Dupont'

const JSON_LEAK = 'Unexpected token \'J\', "Jean Dupont, 12 rue des Lilas" is not valid JSON'

/** Tous les cas du fichier, pour l'idempotence. */
const SAMPLES: string[] = []
const sample = (text: string): string => {
  SAMPLES.push(text)
  return text
}

describe('scrubErrorText — chaînes citées', () => {
  it('une chaîne citée (JSON invalide) est masquée', () => {
    const out = scrubErrorText(sample(JSON_LEAK))
    expect(out).not.toMatch(/Jean|Lilas|Dupont/)
    expect(out).toContain('is not valid JSON')
  })

  it('guillemet non fermé (message coupé) : la fin de la ligne est masquée', () => {
    const cut = sample('Unexpected token \'J\', "Jean Dupont, 12 r')
    expect(scrubErrorText(cut)).not.toMatch(/Jean|Dupont/)
  })

  it('chaîne citée à cheval sur la limite de longueur : rien en clair après troncature', () => {
    const long = sample(`${'x'.repeat(MAX_ERROR_MESSAGE - 10)} "Jean Dupont, 12 rue des Lilas" ${'y'.repeat(4_600)}`)
    expect(long.length).toBeGreaterThan(5_000)
    const out = scrubErrorText(long, {}, MAX_ERROR_MESSAGE)
    expect(out.length).toBeLessThanOrEqual(MAX_ERROR_MESSAGE)
    expect(out).not.toMatch(/Jean|Dupont|Lilas/)
    // Coupure brute à 16 000 : la chaîne citée qui chevauche ne passe pas non plus.
    const raw = sample(`${'z'.repeat(MAX_RAW_ERROR_TEXT - 5)}"Jean Dupont"`)
    expect(scrubErrorText(raw)).not.toMatch(/Jean|Dupont/)
  })

  it('guillemets français : le titre du tableau est masqué, l’apostrophe de « d’ouvrir » est gardée', () => {
    const out = scrubErrorText(sample('Impossible d\'ouvrir le tableau « Affaire Dupont »'))
    expect(out).not.toContain('Dupont')
    expect(out).toContain("Impossible d'ouvrir le tableau")
  })

  it('nom de propriété, guillemets typographiques, accents graves, apostrophe ouvrante non fermée', () => {
    expect(scrubErrorText(sample("Cannot read properties of undefined (reading 'secretKey')"))).toBe(
      "Cannot read properties of undefined (reading '…')"
    )
    expect(scrubErrorText(sample('Échec “Jean Dupont” et `Dupont`'))).not.toContain('Dupont')
    expect(scrubErrorText(sample("Cannot open 'Jean Dupont"))).not.toContain('Dupont')
    expect(scrubErrorText(sample("échec pour 'O'Brien' ici"))).not.toContain('Brien')
  })
})

describe('scrubErrorText — chemins', () => {
  it('ENOENT dans le dossier de l’utilisateur', () => {
    const out = scrubErrorText(sample("ENOENT: no such file or directory, open 'C:\\Users\\jdupont\\AppData\\Roaming\\COSINT\\x.json'"))
    expect(out).not.toContain('jdupont')
  })

  it('pile en URL file:///, avec et sans chemin connu de l’application', () => {
    const line = sample(
      '    at EntityNode (file:///C:/Users/Jean%20Dupont/AppData/Local/Programs/COSINT/resources/app.asar/out/renderer/assets/index-BcD3.js:812:45)'
    )
    const known = scrubErrorText(line, { app: [APP_WIN], user: [USER_WIN] })
    expect(known).toContain('<app>')
    expect(known).toContain('index-BcD3.js:812:45')
    expect(known).not.toContain('Dupont')
    const unknown = scrubErrorText(line)
    expect(unknown).toContain('<user>')
    expect(unknown).toContain('index-BcD3.js:812:45')
    expect(unknown).not.toContain('Dupont')
  })

  it('chemin connu donné en URL (renderer) et retrouvé décodé dans un message', () => {
    const appUrl = 'file:///C:/Users/Jean%20Dupont/AppData/Local/Programs/COSINT/resources/app.asar'
    const text = sample('Échec : C:\\Users\\Jean Dupont\\AppData\\Local\\Programs\\COSINT\\resources\\app.asar\\out\\x.js:1:2')
    const out = scrubErrorText(text, { app: [appUrl] })
    expect(out).toContain('<app>')
    expect(out).not.toContain('Dupont')
  })

  it('chemin connu en URL Linux : la forme décodée garde sa barre de tête', () => {
    const out = scrubErrorText(sample('at f (/home/jdupont/apps/COSINT/resources/app.asar/out/x.js:1:2)'), {
      app: ['file:///home/jdupont/apps/COSINT/resources/app.asar']
    })
    expect(out).toBe('at f (<app>/out/x.js:1:2)')
  })

  it('nom avec espace, casse, Linux, macOS', () => {
    for (const text of [
      'C:\\Users\\Jean Dupont\\AppData\\Local\\Programs\\COSINT\\out\\main\\index.js:10:5',
      'c:\\users\\Jean Dupont\\appdata\\local\\x.js:10:5',
      'at f (/home/jdupont/.config/COSINT/a.js:1:2)',
      'at f (/Users/jdupont/Library/Application Support/COSINT/a.js:1:2)'
    ]) {
      const out = scrubErrorText(sample(text))
      expect(out, text).toContain('<user>')
      expect(out, text).not.toMatch(/Dupont|jdupont/)
    }
    // Chemin connu, casse et séparateurs différents.
    const known = scrubErrorText(sample('at x (c:/users/jean dupont/AppData/x.js:1:2)'), { user: [USER_WIN] })
    expect(known).toContain('<user>')
    expect(known).not.toMatch(/dupont/i)
  })

  it('autre disque ou partage réseau (dossier d’enquête) : <path>', () => {
    expect(scrubErrorText(sample('open D:\\Enquêtes\\Affaire Dupont\\tableau.cosint'))).toBe('open <path>')
    expect(scrubErrorText(sample('at f (E:\\outils\\x.js:3:4)'))).toBe('at f (<path>:3:4)')
    expect(scrubErrorText(sample('open \\\\serveur\\Enquetes\\Dupont\\a.json'))).toBe('open <path>')
  })

  it('un chemin connu trop court est ignoré (il masquerait tout)', () => {
    expect(scrubErrorText(sample('a/b C: x'), { app: ['/', 'C:', ''], user: ['C:\\'] })).toBe('a/b C: x')
  })
})

describe('scrubErrorText — adresses', () => {
  it('e-mail et URL distantes masquées, URL locales gardées', () => {
    const out = scrubErrorText(sample('contact prenom.nom@exemple.test via https://exemple.test/profil/jdupont puis wss://relais.exemple.test/x'))
    expect(out).toBe('contact <email> via <url> puis <url>')
    const local = sample('at App (http://localhost:5173/src/App.tsx:10:2)')
    expect(scrubErrorText(local)).toBe('at App (http://localhost:5173/src/App.tsx:10:2)')
    expect(scrubErrorText(sample('ws://127.0.0.1:4444/signal'))).toBe('ws://127.0.0.1:4444/signal')
    // Une version de paquet n'est pas une adresse e-mail.
    expect(scrubErrorText(sample('node_modules/.pnpm/react-dom@18.3.1/x.js'))).toContain('react-dom@18.3.1')
  })
})

/** Message réel de V8 pour un JSON invalide (le contexte cité contient les guillemets du JSON). */
const jsonParseMessage = (source: string): string => {
  try {
    JSON.parse(source)
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('JSON valide inattendu')
}

/** Message réel de V8 pour la lecture d'une propriété de `undefined` (la clé est citée telle quelle). */
const readingMessage = (key: string): { message: string; stack: string } => {
  try {
    const holder: Record<string, Record<string, unknown> | undefined> = {}
    return { message: String(holder.missing![key]), stack: '' }
  } catch (error) {
    return { message: (error as Error).message, stack: (error as Error).stack ?? '' }
  }
}

describe('scrubErrorText — citations piégées (relecture T-0004)', () => {
  it('vrais messages V8 de JSON invalide : le contexte cité ne laisse rien passer', () => {
    for (const source of ['{"t":"Jean","n":Dupont Martin}', '{"email":"a","v":jean.dupont}']) {
      const message = sample(jsonParseMessage(source))
      expect(scrubErrorText(message), message).not.toMatch(/Dupont|jean\.dupon/i)
    }
  })

  it('le même guillemet à l’intérieur de la valeur', () => {
    expect(scrubErrorText(sample('Board "Jean "le Rouge" Dupont" failed'))).not.toMatch(/Rouge|Dupont/)
    const reading = readingMessage("Founders' club Dupont")
    expect(scrubErrorText(sample(reading.message))).not.toContain('Dupont')
    expect(scrubErrorText(sample(reading.stack))).not.toContain('Dupont')
    expect(scrubErrorText(sample("ENOENT: no such file or directory, open '/mnt/data/Founders' club Dupont/board.json'"))).not.toContain(
      'Dupont'
    )
  })

  it('une valeur sur plusieurs lignes est masquée en entier, sauts de ligne gardés', () => {
    const reading = readingMessage('Jean\nDupont, 12 rue Victor Hugo')
    const report = scrubReport(reading)
    expect(report.message).not.toMatch(/Dupont|Hugo/)
    expect(report.stack).not.toMatch(/Dupont|Hugo/)
    sample(reading.message)
    sample(reading.stack)
    for (const text of [
      'Board "Jean\nDupont, 12 rue Victor Hugo" failed',
      'Impossible d’importer « Jean\nDupont, 12 rue X » : erreur',
      "reading 'Jean\nDupont 12 rue X'"
    ]) {
      const out = scrubErrorText(sample(text))
      expect(out, text).not.toMatch(/Dupont/)
      expect(out.split('\n')).toHaveLength(2)
    }
  })

  it('les lignes de pile sans guillemet restent lisibles', () => {
    const frames = sample('TypeError: x\n    at EntityNode (<app>/out/renderer/assets/index-BcD3.js:812:45)\n    at App (http://localhost:5173/src/App.tsx:10:2)')
    expect(scrubErrorText(frames)).toBe(frames)
  })
})

describe('scrubErrorText — réseau et autres chemins (relecture T-0004)', () => {
  it('nom d’hôte d’une erreur réseau et adresse IP', () => {
    expect(scrubErrorText(sample('getaddrinfo ENOTFOUND jean-dupont.fr'))).toBe('getaddrinfo ENOTFOUND <host>')
    expect(scrubErrorText(sample('connect ECONNREFUSED 203.0.113.7:443'))).toBe('connect ECONNREFUSED <host>')
    expect(scrubErrorText(sample('EPHOTOFORBIDDEN cdn.jean-dupont.fr'))).toBe('EPHOTOFORBIDDEN <host>')
    const tls = sample(
      "Hostname/IP does not match certificate's altnames: Host: jean-dupont.fr. is not in the cert's altnames: DNS:*.github.io"
    )
    expect(scrubErrorText(tls)).not.toMatch(/jean-dupont|github/)
    expect(scrubErrorText(sample('pair 198.51.100.4 injoignable'))).toBe('pair <ip> injoignable')
    expect(scrubErrorText(sample('signal ws://127.0.0.1:4444 et 0.0.0.0'))).toBe('signal ws://127.0.0.1:4444 et 0.0.0.0')
  })

  it('URL contenant une apostrophe : masquée en entier', () => {
    expect(scrubErrorText(sample("fetch failed https://site.example/u/O'Brien-Jean/photo"))).toBe('fetch failed <url>')
  })

  it('disques amovibles Linux et macOS, chemins Unix hors du dossier personnel, partages réseau', () => {
    for (const text of [
      'at x (/run/media/jean/USB/a.js:1:2)',
      'open /media/jean/USB/a.js',
      'open /Volumes/Disque Jean Dupont/a.js',
      'open /mnt/enquetes/Dupont/a.json',
      'open \\\\?\\UNC\\srv\\Users\\Jean Dupont\\x.txt',
      'open file://fileserver/enquetes/Dupont Jean/a.js'
    ]) {
      expect(scrubErrorText(sample(text)), text).not.toMatch(/jean|Dupont/i)
    }
    // Limite voulue : après <user>, la suite d'un chemin NON cité reste lisible (elle situe
    // l'erreur dans une pile). Les messages de Node citent leurs chemins, qui sont donc masqués.
    expect(scrubErrorText(sample('open /media/jean/Enquete/a.js'))).toBe('open <user>/Enquete/a.js')
    // Ce qui n'est pas un chemin absolu ne bouge pas.
    for (const text of ['le 29/11/2026', 'km/h et and/or', 'node:internal/process/task_queues:95:5']) {
      expect(scrubErrorText(sample(text)), text).toBe(text)
    }
  })
})

describe('scrubErrorText — bornes et idempotence', () => {
  it('la longueur maximale est respectée, de préférence sur une fin de ligne', () => {
    const stack = sample(Array.from({ length: 200 }, (_, i) => `    at fn${i} (<app>/out/main/index.js:${i}:1)`).join('\n'))
    const out = scrubErrorText(stack)
    expect(out.length).toBeLessThanOrEqual(MAX_ERROR_TOTAL)
    expect(out.endsWith('\n…')).toBe(true)
  })

  it('entrées pathologiques de 16 000 caractères : temps linéaire (le processus principal ne doit pas geler)', () => {
    const inputs = [
      'a'.repeat(MAX_RAW_ERROR_TEXT),
      'a.'.repeat(MAX_RAW_ERROR_TEXT / 2),
      "' a".repeat(MAX_RAW_ERROR_TEXT / 3),
      "'a'b".repeat(MAX_RAW_ERROR_TEXT / 4),
      '"'.repeat(MAX_RAW_ERROR_TEXT),
      'C:\\Users\\'.repeat(MAX_RAW_ERROR_TEXT / 9),
      'x@'.repeat(MAX_RAW_ERROR_TEXT / 2),
      'https://'.repeat(MAX_RAW_ERROR_TEXT / 8)
    ]
    const known = { app: [APP_WIN], user: [USER_WIN] }
    const start = performance.now()
    for (const text of inputs) scrubReport({ message: text, stack: text }, known)
    expect(performance.now() - start).toBeLessThan(1_500)
  })

  it('retours chariot normalisés', () => {
    expect(scrubErrorText(sample('a\r\nb\rc'))).toBe('a\nb\nc')
  })

  it('appliquer deux fois ne change plus rien (renderer puis processus principal)', () => {
    const known = { app: [APP_WIN], user: [USER_WIN] }
    for (const text of SAMPLES) {
      for (const max of [MAX_ERROR_TOTAL, MAX_ERROR_MESSAGE, 40]) {
        const once = scrubErrorText(text, known, max)
        expect(scrubErrorText(once, known, max), text.slice(0, 60)).toBe(once)
        const bare = scrubErrorText(text, {}, max)
        expect(scrubErrorText(bare, {}, max), text.slice(0, 60)).toBe(bare)
      }
    }
  })

  it('scrubReport : message ≤ 500, total ≤ 2 000, idempotent', () => {
    const raw = { message: `TypeError: ${'m'.repeat(3_000)}`, stack: `TypeError: x\n${'    at f (<app>/x.js:1:1)\n'.repeat(400)}` }
    const once = scrubReport(raw)
    expect(once.message.length).toBeLessThanOrEqual(MAX_ERROR_MESSAGE)
    expect(once.message.length + once.stack.length).toBeLessThanOrEqual(MAX_ERROR_TOTAL)
    expect(scrubReport(once)).toEqual(once)
  })
})

describe('describeThrown', () => {
  it('Error : nom, message, pile', () => {
    const error = new TypeError('boom')
    const out = describeThrown(error)
    expect(out.message).toBe('TypeError: boom')
    expect(out.stack).toContain('boom')
  })

  it('chaîne : la chaîne', () => {
    expect(describeThrown('raté')).toEqual({ message: 'raté', stack: '' })
  })

  it('objet du tableau, undefined, objet circulaire : seulement le type, jamais le contenu', () => {
    expect(JSON.stringify(describeThrown({ nom: 'Jean Dupont' }))).not.toContain('Jean')
    expect(describeThrown({ nom: 'Jean Dupont' }).message).toContain('[object Object]')
    expect(describeThrown(undefined).message).toContain('[object Undefined]')
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(() => describeThrown(circular)).not.toThrow()
  })

  it('une Error dont un champ n’est pas une chaîne ne lève pas', () => {
    const odd = new Error('x')
    Object.defineProperty(odd, 'message', { value: { nom: 'Jean Dupont' } })
    const out = describeThrown(odd)
    expect(JSON.stringify(out)).not.toContain('Jean')
  })
})

describe('sanitizeRendererReport', () => {
  it('refuse ce qui n’est pas un rapport', () => {
    for (const payload of [null, undefined, 42, 'texte', [], { message: 42 }, { stack: 'x' }]) {
      expect(sanitizeRendererReport(payload), JSON.stringify(payload) ?? 'undefined').toBeNull()
    }
  })

  it('ramène kind et scope à une valeur connue et ne garde aucun autre champ', () => {
    const out = sanitizeRendererReport({ kind: 'pirate', scope: 'ailleurs', message: 'm', stack: 7, board: { titre: 'Affaire' } })
    expect(out).toEqual({ kind: 'error', scope: 'window', message: 'm', stack: '' })
    expect(sanitizeRendererReport({ kind: 'boundary', scope: 'node', message: 'm', stack: 's' })).toEqual({
      kind: 'boundary',
      scope: 'node',
      message: 'm',
      stack: 's'
    })
  })

  it('un message de 1 Mo est coupé', () => {
    const out = sanitizeRendererReport({ kind: 'error', scope: 'root', message: 'a'.repeat(1_000_000), stack: 'b'.repeat(1_000_000) })
    expect(out?.message.length).toBe(MAX_RAW_ERROR_TEXT)
    expect(out?.stack.length).toBe(MAX_RAW_ERROR_TEXT)
  })
})
