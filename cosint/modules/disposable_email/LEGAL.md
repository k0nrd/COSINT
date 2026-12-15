# Perimetre legal — disposable_email

## FR

Ce module fonctionne entièrement hors ligne : il compare le domaine de
l'adresse à une liste publique de domaines d'e-mails jetables (domaine public,
CC0), embarquée et mise à jour à chaque version. Aucune requête réseau, aucun
tiers contacté, aucune donnée transmise. Base légale : intérêt légitime (RGPD
art. 6.1.f) ; données publiques.

- **Source** : <https://github.com/disposable-email-domains/disposable-email-domains>
  (fichier `disposable_email_blocklist.conf`), licence CC0 1.0 (copie dans
  `data/LICENSE.txt`). Aucune obligation d'attribution ; elle est donnée par
  courtoisie.
- **Réseau / robots.txt** : sans objet. `scope.domains` contient `github.com`
  uniquement parce que le schéma du manifeste exige un hôte ; le module
  n'utilise jamais `ctx.http_session`. La liste est rafraîchie par le
  mainteneur au moment d'une publication, jamais à l'exécution.
- **Données produites** : le domaine normalisé (`domain`) et un indicateur
  `disposable` (`true` / `false`). La partie locale de l'adresse (avant `@`)
  n'est ni conservée ni émise. Aucune donnée sensible, aucun mot de passe.
- **Limite d'interprétation** : `disposable=false` signifie seulement « absent
  de la liste » ; ce n'est pas une preuve que l'adresse est durable ou réelle.

## EN

This module runs entirely offline: it compares the address's domain with a
public list of disposable email domains (public domain, CC0), bundled and
refreshed at each release. No network request, no third party contacted, no
data sent. Legal basis: legitimate interest (GDPR art. 6.1.f); public data.

- **Source**: <https://github.com/disposable-email-domains/disposable-email-domains>,
  CC0 1.0 licence (copy in `data/LICENSE.txt`).
- **Network / robots.txt**: not applicable. `github.com` in `scope.domains` is
  a schema-required placeholder; the module never uses `ctx.http_session`.
- **Output**: the normalised domain (`domain`) and a `disposable` flag
  (`true` / `false`). The local part of the address is never emitted.
- **Interpretation**: `disposable=false` only means "not on the list".

## Retrait / takedown

Un opérateur de domaine listé à tort doit demander la correction en amont
(dépôt disposable-email-domains) ; la correction est reprise au prochain
rafraîchissement de `data/`. Contact : voir README.md.
