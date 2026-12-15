/**
 * v2.0 — aperçu des profils : nettoyage partagé (src/shared/profilePreview).
 *
 * Les tableaux « vecteurs §1.6 » sont les MÊMES que ceux du module Python
 * `username_sites` (`clean_text`, `clean_image_url`) : les deux côtés doivent rendre
 * exactement ces valeurs. Aucun accès réseau.
 */
import { describe, expect, it } from 'vitest'
import {
  PREVIEW_FIELD,
  PREVIEW_LIMITS,
  cleanCategoryKey,
  cleanHandle,
  cleanPreviewImageUrl,
  cleanPreviewText
} from '@shared/profilePreview'

describe('contrat des champs d’aperçu', () => {
  it('noms de champs et plafonds du contrat Python ⇄ TS', () => {
    expect(PREVIEW_FIELD).toEqual({
      displayName: 'profile_display_name',
      bio: 'profile_bio',
      imageUrl: 'profile_image_url',
      category: 'site_category'
    })
    expect(PREVIEW_LIMITS).toEqual({ name: 80, bio: 300, imageUrl: 500, handle: 64, category: 32, summary: 300 })
  })
})

describe('cleanPreviewText — vecteurs §1.6 (identiques côté Python)', () => {
  const vectors: Array<[unknown, number, string]> = [
    ['  Alex&nbsp;Martin  ', 80, 'Alex Martin'],
    ['<b>Alex</b> &amp; Co', 80, 'Alex & Co'],
    ['Alex‮Martin', 80, 'AlexMartin'],
    ['Line1\nLine2\tEnd', 80, 'Line1 Line2 End'],
    ['&#39;q&#x27;', 80, "'q'"],
    ['x'.repeat(100), 80, `${'x'.repeat(79)}…`],
    ['x'.repeat(400), 300, `${'x'.repeat(299)}…`],
    ['', 80, ''],
    [42, 80, ''],
    [null, 80, ''],
    [undefined, 80, ''],
    [['Alex'], 80, '']
  ]
  it.each(vectors)('%j (max %i) → %j', (input, max, expected) => {
    expect(cleanPreviewText(input, max)).toBe(expected)
  })
})

describe('cleanPreviewText — règles', () => {
  it('décode les entités de la liste et les entités numériques, en une seule passe', () => {
    expect(cleanPreviewText('&lt;3 &quot;Alex&quot; &apos;A&apos;', 80)).toBe('<3 "Alex" \'A\'')
    expect(cleanPreviewText('a &gt; b', 80)).toBe('a > b')
    expect(cleanPreviewText('caf&#233; &#x1F600;', 80)).toBe('café 😀')
    // « &amp;lt; » devient « &lt; » (texte), jamais « < ».
    expect(cleanPreviewText('a &amp;lt;b&amp;gt; c', 80)).toBe('a &lt;b&gt; c')
    // Entité hors liste ou sans point-virgule : laissée telle quelle.
    expect(cleanPreviewText('&eacute; &amp', 80)).toBe('&eacute; &amp')
  })

  it('retire une balise injectée, même encodée en entités', () => {
    expect(cleanPreviewText('Bio &lt;script&gt;alert(1)&lt;/script&gt; fin', 80)).toBe('Bio alert(1) fin')
    expect(cleanPreviewText('<img src=x onerror="alert(1)">Alex', 80)).toBe('Alex')
  })

  it('ne retire pas une « balise » de plus de 500 caractères (borne de la recherche)', () => {
    const long = `<${'a'.repeat(501)}>`
    expect(cleanPreviewText(long, 600)).toBe(long)
  })

  it('retire les contrôles bidi, les caractères de largeur nulle et les points de code invalides', () => {
    expect(cleanPreviewText('A​l‍e⁦x⁩﻿', 80)).toBe('Alex')
    expect(cleanPreviewText('A\u0000l\u001fex', 80)).toBe('Alex')
    expect(cleanPreviewText('A&#0;l&#xD800;e&#x110000;x', 80)).toBe('Alex')
    expect(cleanPreviewText('Alex', 80)).toBe('Alex')
  })

  it('normalise en NFC', () => {
    const decomposed = 'Café'
    expect(cleanPreviewText(decomposed, 80)).toBe('Café')
  })

  it('tronque en points de code (un emoji n’est jamais coupé en deux)', () => {
    const out = cleanPreviewText('😀'.repeat(10), 5)
    expect(out).toBe('😀😀😀😀…')
    expect(Array.from(out)).toHaveLength(5)
  })

  it('pas d’espace avant les points de suspension', () => {
    expect(cleanPreviewText('abcd efgh', 6)).toBe('abcd…')
  })

  it('une longueur pile au plafond n’est pas tronquée', () => {
    expect(cleanPreviewText('x'.repeat(80), 80)).toBe('x'.repeat(80))
  })

  it('un texte réduit à des balises ou à des espaces donne ""', () => {
    expect(cleanPreviewText('<br/>   <hr>', 80)).toBe('')
  })
})

describe('cleanPreviewImageUrl — vecteurs §1.6 (identiques côté Python)', () => {
  const longUrl = `https://cdn.example.org/${'a'.repeat(480)}.png`
  const vectors: Array<[unknown, string]> = [
    ['https://cdn.example.org/a.png', 'https://cdn.example.org/a.png'],
    ['//cdn.example.org/a.png', 'https://cdn.example.org/a.png'],
    ['/a.png', ''],
    ['javascript:alert(1)', ''],
    ['https://u:p@cdn.example.org/a.png', ''],
    ['https://cdn.example.org/a b.png', ''],
    ['https://cdn.example.org:8443/a.png', ''],
    ['http://cdn.example.org/a.png', 'http://cdn.example.org/a.png'],
    [longUrl, '']
  ]
  it.each(vectors)('%j → %j', (input, expected) => {
    expect(cleanPreviewImageUrl(input)).toBe(expected)
  })

  it('la limite de 500 caractères est inclusive', () => {
    const base = 'https://cdn.example.org/'
    const exact = `${base}${'a'.repeat(500 - base.length)}`
    expect(exact).toHaveLength(500)
    expect(cleanPreviewImageUrl(exact)).toBe(exact)
    expect(cleanPreviewImageUrl(`${exact}a`)).toBe('')
  })
})

describe('cleanPreviewImageUrl — règles', () => {
  it('refuse les non-chaînes, data:, les adresses relatives et les autres schémas', () => {
    for (const raw of [undefined, null, 42, {}, 'data:image/png;base64,AAAA', 'a.png', 'ftp://cdn.example.org/a.png']) {
      expect(cleanPreviewImageUrl(raw)).toBe('')
    }
  })

  it('le schéma doit être écrit en minuscules (même règle que le module Python)', () => {
    expect(cleanPreviewImageUrl('HTTPS://cdn.example.org/a.png')).toBe('')
  })

  it('refuse un @ dans l’autorité, même sans identifiant', () => {
    expect(cleanPreviewImageUrl('https://@cdn.example.org/a.png')).toBe('')
    expect(cleanPreviewImageUrl('https://user@cdn.example.org/a.png')).toBe('')
    // Un @ dans le chemin n'est pas un identifiant.
    expect(cleanPreviewImageUrl('https://cdn.example.org/@alex/a.png')).toBe('https://cdn.example.org/@alex/a.png')
  })

  it('refuse les caractères de contrôle et de format (bidi)', () => {
    expect(cleanPreviewImageUrl('https://cdn.example.org/a‮.png')).toBe('')
    expect(cleanPreviewImageUrl('https://cdn.example.org/a\u0000.png')).toBe('')
    expect(cleanPreviewImageUrl('https://cdn.example.org/a.png\n')).toBe('')
    expect(cleanPreviewImageUrl(' https://cdn.example.org/a.png')).toBe('')
  })

  it('accepte le port par défaut écrit explicitement, renvoie la chaîne telle quelle', () => {
    expect(cleanPreviewImageUrl('https://cdn.example.org:443/a.png?s=128')).toBe('https://cdn.example.org:443/a.png?s=128')
  })

  it('refuse une autorité vide, une barre oblique inverse ou une adresse illisible', () => {
    // `new URL` lirait « https:///a.png » comme l'hôte « a.png » : refusé avant.
    expect(cleanPreviewImageUrl('https:///a.png')).toBe('')
    expect(cleanPreviewImageUrl('https://')).toBe('')
    expect(cleanPreviewImageUrl('https://?x=1')).toBe('')
    expect(cleanPreviewImageUrl('https://cdn.example.org\\@evil.example.net/a.png')).toBe('')
    expect(cleanPreviewImageUrl('https://cdn.example.org/a\\b.png')).toBe('')
    expect(cleanPreviewImageUrl('https://[::1/a.png')).toBe('')
  })
})

describe('cleanCategoryKey', () => {
  it('garde les clés WhatsMyName', () => {
    for (const key of ['social', 'coding', 'tech', 'a', 'x-y_z 9']) expect(cleanCategoryKey(key)).toBe(key)
  })
  it('refuse le reste', () => {
    for (const key of ['', 'Social', 'Social!', '9gag', ' social', 'xx NSFW xx', 'a'.repeat(33), 42, null, undefined]) {
      expect(cleanCategoryKey(key)).toBe('')
    }
    expect(cleanCategoryKey('a'.repeat(32))).toBe('a'.repeat(32))
  })
})

describe('cleanHandle', () => {
  it('retire UN « @ » de tête', () => {
    expect(cleanHandle('@god')).toBe('god')
    expect(cleanHandle('god')).toBe('god')
    expect(cleanHandle('@@god')).toBe('@god')
  })
  it('1 à 64 points de code, sans espace ni contrôle', () => {
    expect(cleanHandle('')).toBe('')
    expect(cleanHandle('@')).toBe('')
    expect(cleanHandle('a'.repeat(64))).toBe('a'.repeat(64))
    expect(cleanHandle('a'.repeat(65))).toBe('')
    expect(cleanHandle('😀'.repeat(64))).toBe('😀'.repeat(64))
    expect(cleanHandle('god mode')).toBe('')
    expect(cleanHandle('god\t')).toBe('')
    expect(cleanHandle('go‮d')).toBe('')
    expect(cleanHandle(42)).toBe('')
    expect(cleanHandle(undefined)).toBe('')
  })
})
