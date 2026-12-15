# RDAP Domain Registration (`rdap_domain`)

> Module par défaut COSINT — kind `domain`, cibles `domain` (une URL, un
> sous-domaine ou une adresse e-mail sont réduits à leur domaine enregistrable).
> Tier `bundled`, licence MIT.

## 1. Ce que fait le module

Il récupère les **données d'enregistrement publiques** d'un domaine via RDAP
(RFC 9083), le successeur standard et structuré (JSON) du WHOIS.

1. La cible est normalisée : hôte extrait de l'URL, `www.` retiré, minuscules,
   encodage IDNA (`café.fr` → `xn--caf-dma.fr`), puis réduction au domaine
   enregistrable : les 2 derniers labels, ou les 3 derniers quand
   l'avant-dernier est `co|com|org|net|gov|ac` sous un ccTLD à 2 lettres
   (`news.bbc.co.uk` → `bbc.co.uk`). Une IP ou un nom invalide ne déclenche
   aucune requête.
2. **Une seule requête** : `GET https://rdap.org/domain/<domaine>`. rdap.org
   répond 302 vers le serveur RDAP du registre ; le client du moteur suit la
   redirection en re-vérifiant le scope et robots.txt à chaque saut.
3. Les liens `rel=related` (RDAP du bureau d'enregistrement, ex.
   rdap.markmonitor.com) ne sont **jamais** suivis.

## 2. Source

- Service d'amorçage : <https://rdap.org/> (<https://about.rdap.org/>).
- Registres déclarés dans `scope.domains` : `rdap.verisign.com` (.com/.net),
  `rdap.publicinterestregistry.org` (.org), `rdap.nic.fr` (.fr et TLD AFNIC),
  `pubapi.registry.google` (.app, .dev…), `rdap.nominet.uk` (.uk),
  `rdap.identitydigital.services` (.info et autres TLD Identity Digital).

## 3. Données extraites

| `Finding.field` | Origine RDAP | Confiance |
|---|---|---|
| `domain` | `ldhName` (minuscules) | 0.99 |
| `registrar` | entité `registrar`, vCard `fn` | 0.95 |
| `registrar_iana_id` | `publicIds[type="IANA Registrar ID"]` | 0.95 |
| `website` | premier lien `text/html` du registrar, sinon vCard `url` | 0.80 |
| `email` | e-mail de l'entité **abuse** (rôle, jamais un contact personnel) | 0.85 |
| `company` | titulaire : vCard `org` (ou `fn` si non personne physique) **non masqué** | 0.70 |
| `country` | titulaire : dernier élément de `adr` (sinon paramètre `cc`) non masqué | 0.60 |
| `registered_at` | `events[registration]` | 0.95 |
| `expires_at` | `events[expiration]` | 0.95 |
| `updated_at` | `events["last changed"]` | 0.90 |
| `domain_status` | `status[]` joints par `, ` | 0.95 |
| `nameserver` | `nameservers[].ldhName` (minuscules, dédoublonnés, max 20) | 0.95 |

`site` = hôte final (le registre), `url` = `links[rel=self].href` ou l'URL finale.

## 4. Statuts

| Situation | Résultat |
|---|---|
| 404 / 400 / 410 (TLD sans RDAP, domaine inexistant) | aucun finding |
| 200 sans objet `domain` (soft-404) | aucun finding |
| Redirection vers un registre hors scope | `Degraded("rdap_registry_not_in_scope:<hôte>")` |
| 429 | `TransientError(retry_after_s = Retry-After ou 30)` |
| 5xx | `TransientError` |
| Page Cloudflare / CAPTCHA | `Blocked` |
| JSON invalide | `Degraded` |

## 5. Limites

- Le scope ne couvre que 7 serveurs RDAP. Les TLD gérés par d'autres registres
  (CentralNic, etc.) remontent en `Degraded` ou sans
  résultat. `.io` répond 404 chez rdap.org (pas d'amorçage RDAP pour ce TLD).
- La règle de domaine enregistrable est volontairement simple : les deux derniers
  labels, trois sous un ccTLD à 2 lettres avec un second niveau public (`co.uk`), ou
  quand la fin du nom figure dans un court extrait de la Public Suffix List recopié dans
  `module.py` (`gouv.fr`, `github.io`, `blogspot.com`…, sous MPL 2.0). `foo.blogspot.com`
  reste donc `foo.blogspot.com`, mais un hébergeur absent de l'extrait est réduit à ses
  deux derniers labels : `foo.hebergeur-inconnu.net` donne `hebergeur-inconnu.net`.
- Les données du titulaire sont presque toujours masquées (RGPD) : `company`
  et `country` sont rares. Le module ne tente jamais de les démasquer.
- Débit très prudent (0,2 req/s par hôte) : rdap.org limite après ~7 requêtes
  rapides.

## 6. Exemple

```bash
python -m cli.cosint lookup --target=github.com --kind domain --modules rdap_domain --format json
```

Extrait (live, 2026-11-09) : `domain=github.com`, `registrar=MarkMonitor Inc.`,
`registrar_iana_id=292`, `website=http://www.markmonitor.com`,
`email=abusecomplaints@markmonitor.com`, `registered_at=2007-10-09T18:20:50Z`,
`expires_at=2028-10-09T18:20:50Z`, `domain_status=client delete prohibited, …`,
`nameserver=dns1.p08.nsone.net` …

## 7. Fixtures

- `fixtures/hit.json` — réponse réelle Verisign pour github.com (2026-11-09, notices réduites).
- `fixtures/hit_fr.json` — réponse réelle AFNIC pour example.fr, réduite ; le
  contact administratif réel a été remplacé par des valeurs fictives.
- `fixtures/registrant_org.json` — réponse **synthétique** au format ICANN
  (titulaire avec organisation publiée et nom masqué) pour tester `company`/`country`.
- `fixtures/miss.json` — 404 réel de rdap.org (`example.io`).
- `fixtures/soft_404.json` — 200 avec objet d'erreur RDAP.
- `fixtures/blocked.html` — interstitielle Cloudflare.
- `fixtures/rate_limit.json`, `malformed.json`, `upstream_503.json` — cas d'erreur.

```bash
python -m pytest -q -p no:cacheprovider modules/rdap_domain/tests
python -m cli.cosint module probe rdap_domain
```
