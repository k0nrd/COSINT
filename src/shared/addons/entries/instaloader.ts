// v2.0 — Add-on « instaloader » (profil Instagram PUBLIC, en anonyme).
//
// JAMAIS de connexion : aucune option --login / --sessionfile / --load-cookies /
// --cookiefile / --password ; le home isolé (userData/addons/instaloader/home) ne
// contient aucune session (Instaloader ne charge une session que si --login est donné).
//
// Vérifié sur instaloader 4.16 (PyPI, instaloader/__main__.py) et par exécution réelle :
//  - --no-posts --no-profile-pic : seul le profil est lu (aucune publication, aucune
//    image) ; --no-pictures --no-videos --no-video-thumbnails --no-captions : garde-fous
//    supplémentaires ; --no-compress-json : <out>/<profil>/<profil>_<id>.json lisible ;
//  - --no-resume : aucun fichier de reprise ; --no-iphone : pas de requête à l'API iPhone ;
//  - --max-connection-attempts 1 --request-timeout 30 --abort-on 401,429 : pas de
//    nouvelles tentatives ni d'attente de plusieurs minutes quand Instagram limite
//    (le limiteur d'Instaloader peut sinon dormir longtemps) → erreur nette
//    « rate-limited » / « login-required » (analyseur) ;
//  - cible après « -- » : un nom commençant par « - » serait un code de publication,
//    « + » un fichier d'options, « @ » / « # » / « : » / « % » d'autres cibles —
//    tous refusés par targetRule 'instagram' ([A-Za-z0-9._]{1,30}) ;
//  - code 1 = NON_FATAL_ERROR (ex. « Profile X does not exist. ») : accepté, l'analyseur
//    décide (profil absent → 'empty') ; 4 = abandon (401/429) → erreur.
// Mesure réelle « instagram » (anonyme, 2026-11-09) : code 0, 2,6 s, profil lu.
import type { AddonCatalogEntry } from '../types'

export const instaloader: AddonCatalogEntry = {
  id: 'instaloader',
  slug: 'addon_instaloader',
  name: 'Instaloader',
  version: '4.16',
  repo: 'https://github.com/instaloader/instaloader',
  license: 'MIT',
  install: {
    type: 'pip',
    distribution: 'instaloader',
    requirement: 'instaloader==4.16',
    lockFile: 'instaloader.txt',
    lockSha256: '13da9bf368d75d7700723d22d4931eb3879fe90488b6fc4f8b43101b48041577',
    // Verrou vérifié jusqu'à cp314 : borné tant que la 3.15 n'a pas été essayée (D18).
    python: { min: [3, 11], maxExclusive: [3, 15] },
    onlyBinary: true,
    entry: { module: 'instaloader' }
  },
  input: 'text',
  inputs: ['username', 'social'],
  targetRule: 'instagram',
  targetEndOfOptions: true,
  argv: [
    '--quiet',
    '--no-posts',
    '--no-profile-pic',
    '--no-pictures',
    '--no-videos',
    '--no-video-thumbnails',
    '--no-captions',
    '--no-compress-json',
    '--no-resume',
    '--no-iphone',
    '--max-connection-attempts',
    '1',
    '--request-timeout',
    '30',
    '--abort-on',
    '401,429',
    '--',
    '{target}'
  ],
  output: {
    parser: 'instaloader',
    files: [{ pattern: '*/*.json', maxBytes: 4 * 1024 * 1024, maxFiles: 2 }],
    okExitCodes: [0, 1]
  },
  timeoutMs: 120_000,
  maxFindings: 30,
  risk: 'active',
  opsecNotice: true,
  contacts: {
    fr: 'Instagram (un profil public, sans connexion)',
    en: 'Instagram (one public profile, no login)',
    pl: 'Instagram (jeden profil publiczny, bez logowania)'
  },
  notice: {
    fr: "Instaloader consulte le profil Instagram PUBLIC recherché, sans connexion ni cookie, et n'en garde que les métadonnées (nom, biographie, liens, compteurs, coordonnées professionnelles publiées) : aucune publication ni image n'est téléchargée, et un compte privé ne révèle rien de plus. Instagram voit la requête depuis votre adresse IP et la limite souvent (erreur « rate-limited » : réessayez plus tard, ne relancez pas en boucle). Les conditions d'utilisation de Meta interdisent la collecte automatisée sans autorisation, et le profil contient des données personnelles : n'utilisez cet outil que dans un cadre légal (RGPD : finalité, minimisation). Outil tiers (licence MIT) installé depuis PyPI sur votre poste ; COSINT ne le redistribue pas.",
    en: 'Instaloader looks up the searched PUBLIC Instagram profile, without login or cookies, and keeps only its metadata (name, biography, links, counters, published business contact details): no post or picture is downloaded, and a private account reveals nothing more. Instagram sees the request from your IP address and often rate-limits it ("rate-limited" error: try again later, do not retry in a loop). Meta’s terms of use forbid automated collection without permission, and the profile contains personal data: only use this tool within a lawful framework (GDPR: purpose, minimisation). Third-party tool (MIT licence) installed from PyPI on your machine; COSINT does not redistribute it.',
    pl: 'Instaloader sprawdza szukany PUBLICZNY profil Instagram, bez logowania i bez plików cookie, i zachowuje tylko jego metadane (nazwa, biografia, linki, liczniki, opublikowane dane kontaktowe firmy): żadne posty ani zdjęcia nie są pobierane, a konto prywatne nie ujawnia nic więcej. Instagram widzi zapytanie z Twojego adresu IP i często je ogranicza (błąd „rate-limited”: spróbuj później, nie ponawiaj w pętli). Regulamin Meta zabrania zautomatyzowanego pozyskiwania danych bez zgody, a profil zawiera dane osobowe: używaj tego narzędzia wyłącznie zgodnie z prawem (RODO: cel, minimalizacja). Narzędzie zewnętrzne (licencja MIT) instalowane z PyPI na Twoim komputerze; COSINT go nie rozpowszechnia.'
  },
  approxSizeMb: 16,
  notes:
    'Lock: 6 pure-Python wheels (py3-none-any). Live runs 2026-11-09, anonymous: "instagram" → exit 0, 2.6 s, profile JSON (new API shape: follower_count, bio_links); unknown profile → exit 1, stderr "<x>: Profile <x> does not exist." (parser: empty / profile-not-found). No 401/429 was observed during these runs; the mapping follows the upstream messages (instaloadercontext.py).'
}
