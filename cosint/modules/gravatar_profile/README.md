# Gravatar Public Profile (`gravatar_profile`)

> Module par défaut COSINT 2.0 — kind `email`, cible `email`, tier `bundled`.

## Ce qu'il fait

À partir d'une adresse e-mail, le module retrouve le **profil Gravatar public**
de son titulaire : URL du profil, nom affiché, avatar, comptes vérifiés
(X, GitHub, Instagram, LinkedIn, Mastodon…), employeur, poste, localisation,
biographie et liens publics.

L'adresse est normalisée (espaces retirés, minuscules, préfixe `mailto:`
retiré) puis hachée **localement** : `sha256(email.strip().lower())`. Seule
l'empreinte est envoyée ; **l'adresse ne quitte jamais la machine**. Une
empreinte SHA-256 déjà calculée (64 caractères hexadécimaux) est aussi
acceptée telle quelle.

## Sources

1. `GET https://api.gravatar.com/v3/profiles/{hash}` — Profiles REST API v3,
   documentée, sans clé (<https://docs.gravatar.com/api/profiles/rest-api/>).
2. Repli : `GET https://gravatar.com/avatar/{hash}?d=404&s=80`
   (<https://docs.gravatar.com/api/avatars/images/>) quand le profil n'est pas
   public (404). `200 image/*` ⇒ un avatar existe ; `404` ⇒ aucun.

Une copie du module hors de `modules/` n'est pas dégradée mais **refusée**
par le registre (ramenée au tier `local`, erreur L004 : `robots_override`
est réservé au tier `bundled`).

## Champs renvoyés

| Champ | Origine | Confiance |
|---|---|---|
| `profile_url` | `profile_url` | 0.90 |
| `display_name` | `display_name` | 0.75 |
| `avatar_url` | `avatar_url` (repli : `https://gravatar.com/avatar/{hash}`, 0.80) | 0.90 |
| `profile_url` (site = hôte du compte) | `verified_accounts[].url` non masqués | 0.85 |
| `username` | dernier segment de l'URL pour twitter, github, instagram, mastodon, tiktok, twitch | 0.75 |
| `company` | `company` | 0.65 |
| `job_title` | `job_title` | 0.60 |
| `location` | `location` | 0.60 |
| `bio` | `description` | 0.60 |
| `website` | `links[].url` (si présent) | 0.70 |

## Limites

- Quota anonyme Gravatar : **100 requêtes/heure** (en-têtes `X-RateLimit-*`).
  Un `429`, ou `X-RateLimit-Remaining: 0` sur une réponse non 200, lève
  `TransientError` avec un délai calculé depuis `X-RateLimit-Reset`.
  Une réponse 200 reçue alors que le quota tombe à 0 reste exploitée.
- Débit moteur : 0,2 requête/s par hôte, rafale 1.
- Seuls les profils rendus publics sont visibles ; un profil masqué renvoie
  404 (on ne voit alors, au mieux, que l'avatar).
- L'API anonyme ne renvoie pas toujours `links` (absent le 2026-11-09 pour le
  profil de test) ; le champ `website` n'apparaît que si Gravatar l'expose.
- `robots_override` n'est accordé qu'au tier `bundled` (module situé dans
  `modules/`). Hors de ce dossier, robots.txt interdit `/v3/` et le module se
  limite à l'avatar.
- Redirection vers un hôte non déclaré : `Degraded("tld_not_supported")`.

## Exemple

```bash
python -m cli.cosint lookup --target=beau@automattic.com --kind email \
  --modules gravatar_profile --format json
```

Résultat (vérifié en direct le 2026-11-09, extrait) :

```
profile_url  = https://gravatar.com/beau
display_name = Beau Lebens
avatar_url   = https://0.gravatar.com/avatar/27205e5c…
profile_url  = https://x.com/beaulebens          (site x.com)
username     = beaulebens
company      = Automattic
job_title    = Lead, WooCommerce
location     = Golden, CO
```

`test@example.com` ⇒ `404 {"error":"Profile not found"}` puis avatar `404` ⇒
aucun résultat.

## Tests et fixtures

- `fixtures/hit.json` — réponse réelle réduite (profil de Beau Lebens).
- `fixtures/miss.json` — `404 {"error":"Profile not found"}`.
- `fixtures/soft_404.json` — même corps servi en `200` (aucun résultat).
- `fixtures/blocked.html` — interstitiel Cloudflare.
- `fixtures/rate_limit.json` — `429`.

```bash
python -m pytest -q -p no:cacheprovider modules/gravatar_profile/tests
python -m cli.cosint module probe gravatar_profile
```

## Contact et retrait

Mainteneur : voir `manifest.yaml` (`author`). Procédure de retrait : voir
`LEGAL.md`.
