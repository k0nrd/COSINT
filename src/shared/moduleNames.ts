/**
 * v2.0 (L7, plan §6.4) — noms des modules du catalogue dans les trois langues de l'interface.
 *
 * Une table de DONNÉES pour les 28 slugs de cosint/market/index.json (15 livrés, 13 du Market),
 * pas de clés i18n : le menu, le lancement et le Market lisent le même nom, et le processus
 * principal pourrait le lire aussi. Style « Service — quoi », comme les noms du Market.
 *  - Modules du Market : copie EXACTE des `name` fr/en/pl de l'index (tests/moduleNames.test.ts
 *    le vérifie). Le Market les affiche déjà depuis l'index : il ne remplace le nom que pour un
 *    module livré (`source === 'bundled'`).
 *  - Modules livrés : le manifeste n'a qu'un nom, dans une seule langue ; la table le traduit.
 *  - Polonais non relu par un locuteur natif (D22).
 *
 * RÈGLE : changer un nom de cette table, un `name` de manifeste ou de market.json, c'est GARDER
 * l'ancien texte dans `previousNames`. Les lignes de synthèse déjà écrites sur les tableaux
 * (« Synthèse — <nom> ») sont reconnues par moduleNameVariants : sans l'ancien nom, une relance
 * ajouterait une seconde ligne au lieu de mettre la première à jour. Un module absorbé par un
 * autre (dns_extra_records, github_social_accounts) n'a jamais écrit de synthèse : pas d'entrée.
 *
 * Fichier PUR (ni electron, ni node, ni `@/i18n`) : compilé par tsconfig.node.json et
 * tsconfig.web.json. La langue est toujours passée en paramètre.
 */
import type { MarketLang } from './moduleMarket'

export type ModuleNameLang = MarketLang

export interface ModuleNames {
  readonly fr: string
  readonly en: string
  readonly pl: string
  /** Noms affichés auparavant (manifeste avant L7, ancienne traduction) : jamais retirés. */
  readonly previousNames?: readonly string[]
}

const RAW_NAMES: Record<string, ModuleNames> = {
  // ——— Modules livrés (cosint/modules) : previousNames = nom du manifeste avant L7 ———
  avatar_owner_lookup: {
    fr: 'Propriétaire d’un avatar (GitHub, Mastodon)',
    en: 'Avatar owner (GitHub, Mastodon)',
    pl: 'Właściciel awatara (GitHub, Mastodon)',
    previousNames: ['Avatar URL Owner Lookup']
  },
  bluesky_profile: {
    fr: 'Bluesky — profil public',
    en: 'Bluesky — public profile',
    pl: 'Bluesky — profil publiczny',
    previousNames: ['Bluesky Public Profile']
  },
  devto_profile: {
    fr: 'DEV Community — profil public',
    en: 'DEV Community — public profile',
    pl: 'DEV Community — profil publiczny',
    previousNames: ['DEV Community Profile']
  },
  disposable_email: {
    fr: 'Domaine d’e-mail jetable (hors ligne)',
    en: 'Disposable email domain (offline)',
    pl: 'Jednorazowa domena e-mail (offline)',
    previousNames: ['Disposable Email Domain Check']
  },
  dns_records: {
    fr: 'Enregistrements DNS (Google Public DNS)',
    en: 'DNS records (Google Public DNS)',
    pl: 'Rekordy DNS (Google Public DNS)',
    previousNames: ['DNS Records (Google Public DNS JSON)']
  },
  email_footprint: {
    // fr = nom du manifeste (inchangé : tests/resultPreview.test.ts).
    fr: 'Empreinte publique d’une adresse e-mail',
    en: 'Public footprint of an email address',
    pl: 'Publiczny ślad adresu e-mail'
  },
  github_profile: {
    fr: 'GitHub — profil public et comptes liés',
    en: 'GitHub — public profile and linked accounts',
    pl: 'GitHub — profil publiczny i powiązane konta',
    previousNames: ['GitHub Public User Profile']
  },
  gravatar_profile: {
    fr: 'Gravatar — profil public',
    en: 'Gravatar — public profile',
    pl: 'Gravatar — profil publiczny',
    previousNames: ['Gravatar Public Profile']
  },
  hibp_breach_catalog: {
    fr: 'Have I Been Pwned — catalogue des fuites',
    en: 'Have I Been Pwned — breach catalogue',
    pl: 'Have I Been Pwned — katalog wycieków',
    previousNames: ['Have I Been Pwned Breach Catalogue']
  },
  keybase_profile: {
    fr: 'Keybase — profil et preuves',
    en: 'Keybase — profile and proofs',
    pl: 'Keybase — profil i dowody',
    previousNames: ['Keybase Public Profile and Proofs']
  },
  mastodon_profile: {
    fr: 'Mastodon — profil public (mastodon.social)',
    en: 'Mastodon — public profile (mastodon.social)',
    pl: 'Mastodon — profil publiczny (mastodon.social)',
    previousNames: ['Mastodon Public Profile Lookup']
  },
  phone_parse: {
    // en = nom du manifeste.
    fr: 'Rapport sur un numéro de téléphone (hors ligne)',
    en: 'Phone number report (offline)',
    pl: 'Raport o numerze telefonu (offline)'
  },
  rdap_domain: {
    fr: 'RDAP — enregistrement d’un domaine',
    en: 'RDAP — domain registration',
    pl: 'RDAP — rejestracja domeny',
    previousNames: ['RDAP Domain Registration']
  },
  username_sites: {
    // fr = nom du manifeste (inchangé : tests/resultPreview.test.ts).
    fr: 'Recherche de pseudo multi-sites',
    en: 'Username search across sites',
    pl: 'Wyszukiwanie pseudonimu w wielu serwisach'
  },
  wayback_snapshots: {
    fr: 'Wayback Machine — historique des captures',
    en: 'Wayback Machine — capture history',
    pl: 'Wayback Machine — historia kopii',
    previousNames: ['Wayback Machine Capture History']
  },

  // ——— Modules du Market (cosint/market) : copie exacte de index.json (market.json) ———
  // previousNames = nom du manifeste quand il diffère de market.json (affiché par le clic
  // droit avant L7).
  btc_address: { fr: 'Adresse Bitcoin', en: 'Bitcoin address', pl: 'Adres Bitcoin' },
  company_registries: {
    fr: 'Registres d’entreprises (Norvège, Finlande, Tchéquie, Pologne)',
    en: 'Company registers (Norway, Finland, Czechia, Poland)',
    pl: 'Rejestry przedsiębiorstw (Norwegia, Finlandia, Czechy, Polska)'
  },
  domain_footprint: {
    fr: 'Empreinte d’un domaine — sous-domaines, Microsoft 365, fichiers archivés',
    en: 'Domain footprint — subdomains, Microsoft 365, archived files',
    pl: 'Ślad domeny — subdomeny, Microsoft 365, zarchiwizowane pliki',
    previousNames: ['Domain footprint (subdomains, Microsoft 365, archived files)']
  },
  fr_address_geocode: {
    fr: 'Adresse (Base Adresse Nationale)',
    en: 'French address lookup (BAN)',
    pl: 'Adres we Francji (BAN)'
  },
  fr_company_registry: {
    fr: 'Annuaire des entreprises (France)',
    en: 'French company register',
    pl: 'Francuski rejestr przedsiębiorstw'
  },
  gleif_lei: {
    fr: 'Identifiant d’entité juridique (LEI)',
    en: 'Legal Entity Identifier (LEI)',
    pl: 'Identyfikator podmiotu prawnego (LEI)'
  },
  ip_network_report: {
    fr: 'Rapport réseau d’une adresse IP',
    en: 'IP address network report',
    pl: 'Raport sieciowy adresu IP'
  },
  ipwhois_geo: {
    fr: 'ipwho.is — géolocalisation et hébergeur d’une IP',
    en: 'ipwho.is — IP geolocation and hosting provider',
    pl: 'ipwho.is — geolokalizacja i dostawca hostingu adresu IP'
  },
  npm_maintainer: { fr: 'npm — mainteneur de paquets', en: 'npm — package maintainer', pl: 'npm — opiekun pakietów' },
  openpgp_key_lookup: {
    fr: 'keys.openpgp.org — clé OpenPGP',
    en: 'keys.openpgp.org — OpenPGP key',
    pl: 'keys.openpgp.org — klucz OpenPGP'
  },
  person_name_search: {
    fr: 'Recherche par nom (candidats)',
    en: 'Name search (candidates)',
    pl: 'Wyszukiwanie po nazwisku (kandydaci)'
  },
  phone_complaints_us: {
    fr: 'Signalements de consommateurs (FCC, numéros +1)',
    en: 'Consumer complaints (FCC, +1 numbers)',
    pl: 'Skargi konsumentów (FCC, numery +1)'
  },
  rdap_ip: {
    fr: 'RDAP — titulaire d’une adresse IP',
    en: 'RDAP — IP address holder',
    pl: 'RDAP — właściciel adresu IP',
    // Manifeste : apostrophe droite (déjà reconnue par moduleNameKey, gardée pour mémoire).
    previousNames: ["RDAP — titulaire d'une adresse IP"]
  }
}

function freezeNames(raw: Record<string, ModuleNames>): Readonly<Record<string, ModuleNames>> {
  // Objet SANS prototype : « constructor » ou « __proto__ » n'y sont jamais trouvés.
  const table: Record<string, ModuleNames> = Object.create(null)
  for (const [slug, names] of Object.entries(raw)) {
    table[slug] = Object.freeze({
      fr: names.fr,
      en: names.en,
      pl: names.pl,
      ...(names.previousNames ? { previousNames: Object.freeze([...names.previousNames]) } : {})
    })
  }
  return Object.freeze(table)
}

/** Noms des 28 modules du catalogue, par slug (table figée, sans prototype). */
export const MODULE_NAMES: Readonly<Record<string, ModuleNames>> = freezeNames(RAW_NAMES)

/** Entrée de la table pour ce slug (clés PROPRES seulement), ou null. */
export function moduleNamesOf(slug: unknown): ModuleNames | null {
  if (typeof slug !== 'string' || !Object.hasOwn(MODULE_NAMES, slug)) return null
  return MODULE_NAMES[slug]
}

const TYPOGRAPHIC_APOSTROPHES = /[‘’ʼ]/g

/**
 * Forme de comparaison d'un nom ou d'un libellé : Unicode NFC, apostrophes typographiques
 * (’ ‘ ʼ) ramenées à l'apostrophe droite, blancs repliés en une espace, bords retirés. Deux
 * libellés de même clé désignent le même texte (« d’une » écrit « d'une » par un manifeste).
 */
export function moduleNameKey(text: string): string {
  if (typeof text !== 'string') return ''
  return text.normalize('NFC').replace(TYPOGRAPHIC_APOSTROPHES, "'").replace(/\s+/g, ' ').trim()
}

function namesIn(names: ModuleNames, lang: ModuleNameLang): string {
  return lang === 'fr' ? names.fr : lang === 'pl' ? names.pl : names.en
}

/**
 * Nom affiché d'un module : celui de la table dans la langue demandée ; sinon `fallback` (nom du
 * manifeste) ; sinon le slug. `personal` vrai (module personnel, même s'il porte le slug d'un
 * module du catalogue) : jamais la table, toujours son propre nom.
 */
export function moduleDisplayName(
  slug: string,
  lang: ModuleNameLang,
  fallback?: string | null,
  personal?: boolean
): string {
  if (personal !== true) {
    const names = moduleNamesOf(slug)
    if (names) return namesIn(names, lang)
  }
  if (typeof fallback === 'string' && fallback.trim() !== '') return fallback
  return typeof slug === 'string' ? slug : ''
}

/**
 * Module personnel (dossier de l'utilisateur, jamais un nom de la table) : `source` quand elle
 * est connue (le renderer la pose toujours, voir decorateModules), sinon `origin === 'user'`.
 * Un module installé depuis le Market a `origin: 'user'` mais `source: 'market'`.
 */
export function isPersonalModule(m: { source?: string | null; origin?: string | null }): boolean {
  if (m.source !== undefined && m.source !== null) return m.source === 'personal'
  return m.origin === 'user'
}

/**
 * Tous les noms sous lesquels ce module a pu être écrit sur un tableau : fr, en, pl, puis
 * `previousNames`, le slug (nom de repli), enfin `extra` (libellé courant, nom du manifeste…).
 * Sans doublon au sens de moduleNameKey, dans cet ordre, bords retirés ; les valeurs vides ou
 * non textuelles d'`extra` sont ignorées. Sert à reconnaître une ligne de synthèse écrite dans
 * une autre langue ou sous un ancien nom.
 */
export function moduleNameVariants(slug: string, ...extra: Array<string | null | undefined>): string[] {
  const variants: string[] = []
  const keys = new Set<string>()
  const add = (value: unknown): void => {
    if (typeof value !== 'string') return
    const key = moduleNameKey(value)
    if (key === '' || keys.has(key)) return
    keys.add(key)
    variants.push(value.trim())
  }
  const names = moduleNamesOf(slug)
  if (names) {
    add(names.fr)
    add(names.en)
    add(names.pl)
    for (const previous of names.previousNames ?? []) add(previous)
  }
  add(slug)
  for (const value of extra) add(value)
  return variants
}
