# Contribuer a universal-lookup

Bienvenue. universal-lookup est un framework OSINT **defensif** : on wrappe
des sources publiques, on respecte les CGU, on s'arrete poliment sur
CAPTCHA, on trace tout pour le RGPD. Toute contribution respecte ces
principes ou n'est pas mergee. Pas de negociation.

> **Autorisation = scope des sites que tu wrappes + CGU + robots.txt +
> tier de confiance active.** Le framework ne contourne rien, jamais. Un
> module qui rotate l'UA sur un challenge, dort, retry, ou bypass robots.txt
> est refuse.

---

## 1. Proposer un nouveau module

### 1.1 Ouvrir une issue AVANT la PR

Titre : `[NEW MODULE] <kind>/<slug> — <nom du site>`.

Template issue :

```
### Site cible
Nom:
URL racine:
Type de donnees renvoyees (1 ligne):

### Base legale
- [ ] robots.txt consulte — lien:
- [ ] CGU lues — lien vers la clause automation:
- [ ] Pas de login requis pour acceder aux donnees
- [ ] Pas de PII au-dela du handle public
- [ ] Base legale GDPR identifiee: legitimate_interest | consent | not_applicable

### Kind et scope
kind: username | email | breach | social | domain | phone | image | meta
scope.domains:
scope.auth: none (required est refuse en v1)
scope.reads_only: true

### Rate limiting
per_domain_rps envisage (<= 1.0):
backoff_on_429: exponential | linear | fixed

### Detection CAPTCHA/Cloudflare
Signatures observees (http_status, body_markers, headers_contains):

### Risques
Ce site a-t-il Cloudflare / DataDome / Akamai ?
Politique anti-bot connue ?

### Mainteneur
Auteur (nom ou pseudonyme, sans adresse e-mail):
Contact (URL : page de profil ou depot):
Contact fallback si inactif (URL):
```

### 1.2 Scaffolder le module

Les commandes de ce fichier s'ecrivent `cosint ...` (apres `pip install -e .` depuis
`cosint/`) ou `python -m cli.cosint ...` avec `cosint/` comme dossier courant. La liste
complete des commandes qui existent est dans `MODULE_SDK.md`, §0 bis.

```bash
cosint module new <slug> \
  --kind <kind> \
  --url-template "https://site.tld/{target}" \
  --author "Ton nom" \
  --contact <url_abuse>
```

Le dossier est cree dans `./modules` (option `--dest` pour un autre dossier) ; un
dossier existant est refuse. `--author` prend un nom seul : une adresse e-mail
n'a pas sa place dans le manifeste.

---

## 2. Checklist LEGALE pre-PR (5 bullets, obligatoires)

- [ ] **robots.txt verifie** : horodatage dans `manifest.legal.robots_checked_at`.
- [ ] **CGU autorisent l'automation** : clause pertinente lue (lien dans `manifest.legal.tos_url`).
- [ ] **Donnees reellement publiques** : SANS auth, SANS cookie session, SANS inscription.
- [ ] **Aucun login requis** : `manifest.scope.auth == 'none'`.
- [ ] **Aucune PII au-dela du handle public** : `pii_level` in `{low, medium}`.

---

## 3. Checklist TECHNIQUE pre-PR (9 bullets, obligatoires)

- [ ] `cosint module lint <dossier>` passe sans warning.
- [ ] `cosint module probe <dossier>` rejoue `hit`, `miss`, `blocked` (et `soft_404`
      si declaree) sans echec. Hors ligne : aucune requete reelle.
- [ ] `pytest <dossier>/tests` vert, hors ligne (harnais `core.sdk.testing`) ; fixtures
      synthetiques ou anonymisees, sans PII reelle, jeton ni cookie.
- [ ] README rempli (zero `TODO:` restant).
- [ ] `manifest.version` semver strict, incrementee a chaque modification du module ;
      changement notable ajoute a `cosint/CHANGELOG.md` (les modules n'ont pas de
      CHANGELOG propre).
- [ ] `legal_notice.fr` ET `legal_notice.en` non-vides (>=50 chars).
- [ ] `pii_classes` couvre strictement les champs emis.
- [ ] `blocked_signals` coherent avec les fixtures.
- [ ] `confidence_breakdown` non-vide quand `confidence > 0.5`.

---

## 4. Takedown

Il n'y a ni `make takedown` ni commande `module uninstall` : retirer un module, c'est
supprimer son dossier.

1. Supprimer `modules/<slug>` (ou `market/<slug>` pour un module du Market).
2. Regenerer le catalogue : `cosint market index` (puis `cosint market index --check`
   doit rendre 0).
3. Noter le retrait dans `CHANGELOG.md` (`## [TAKEDOWN] AAAA-MM-JJ`, `- Removed module: <slug>`).
4. Committer ces changements ensemble.

Le moteur ne garde rien a purger : le journal d'audit est en memoire et n'est jamais
ecrit sur disque.

---

## 5. Review mainteneur — criteres non negociables

1. Un `import` de requests/httpx/socket/subprocess/os.system/concurrent.futures/atexit/signal/_thread/asyncio.to_thread dans `module.py` ou un sibling `.py`.
2. Un `time.sleep`, `asyncio.sleep`, UA rotation, ou retry dans `on_blocked` ou dans une boucle appelant `ctx.http_session.*`.
3. Une fixture qui revele un PII, token, cookie, ou nom reel hors seed.
4. Un `Finding.field` non declare dans `manifest.pii_classes`.
5. Un `scope.robots_override: true` sans tier `bundled`.
6. Un manifeste qui declare un `trust_tier` autre que `local` (`bundled`, `community`,
   `community_signed`) ou une `signature`. La verification de signature n'existe pas
   encore : seul un module livre dans `modules/` peut etre `bundled` ; tout autre module
   est ramene a `local` (avertissement `W010`) et sa signature est ignoree (`W020`).
   Soumettre en `local`.
7. Un changement notable du module absent de `cosint/CHANGELOG.md`, ou une
   `manifest.version` inchangee.
8. Un `legal_notice.fr` ou `legal_notice.en` vide ou sans mot-cle legal.
9. Un test qui parle au reseau : les tests passent par le harnais hors ligne
   `core.sdk.testing` (transport simule), jamais par un vrai client HTTP.
