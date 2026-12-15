"""core/manifest_yaml.py — lecture bornee d'un manifest.yaml.

Un manifest.yaml vient d'un dossier pose par l'utilisateur ou par le Market.
Il est lu a la decouverte de chaque module (`module list`), AVANT tout
controle. yaml.SafeLoader n'execute rien, mais quelques octets suffisent a le
faire travailler sans fin ou a gonfler ce qui en sort :

  - cles de fusion `<<` imbriquees : SafeConstructor.flatten_mapping recopie
    les paires fusionnees ; 1,5 Ko de YAML coutaient plus de 240 s ;
  - alias d'alias (« billion laughs ») : l'objet construit reste petit, mais
    tout parcours complet (repr d'une erreur de validation, copie, JSON) est
    exponentiel ; un alias d'une grande chaine la repete autant de fois
    qu'il est cite (1 Mo cite 1000 fois : 2,4 Go au formatage d'une erreur).

API — a utiliser pour TOUT manifest.yaml lu par le moteur (registre, linter,
harness de test, index du Market) :

    load_manifest_yaml(text: str) -> object
        Remplace `yaml.load(text, Loader=yaml.SafeLoader)` : meme objet pour
        un manifeste ordinaire (verifie sur tous les manifestes livres),
        ManifestYamlError des qu'une borne est depassee. Le texte trop grand
        est refuse AVANT toute analyse.

    load_manifest_file(path) -> object
        Lit au plus MAX_MANIFEST_BYTES + 1 octets (jamais le fichier entier
        s'il est plus grand), decode en UTF-8 comme `Path.read_text(
        encoding="utf-8")` (fins de ligne universelles, BOM laisse a PyYAML)
        puis appelle load_manifest_yaml. OSError (fichier absent ou
        illisible) passe telle quelle.

    ManifestYamlError
        Refus d'une borne, fichier non UTF-8 ou valeur hors limites (nombre
        trop long, date impossible). Sous-classe de ValueError ET de
        yaml.YAMLError : un `except yaml.YAMLError` existant l'attrape deja.
        Message court, qui ne recopie jamais l'entree.

    Une erreur de syntaxe reste une yaml.YAMLError de PyYAML (son message ne
    cite que quelques dizaines de caracteres de contexte). Pour un appelant,
    `except yaml.YAMLError` suffit donc a tout refuser proprement.

Bornes (constantes de ce module, lues a chaque appel) :
    MAX_MANIFEST_BYTES  taille du texte, en octets UTF-8 (manifeste livre le
                        plus gros : ~10 Ko) ;
    MAX_ALIASES         nombre d'alias (`*nom`) du document ;
    MAX_DEPTH           imbrication des listes et dictionnaires ;
    MAX_NODES           noeuds du document une fois chaque alias developpe ;
    MAX_SCALAR_CHARS    caracteres des scalaires une fois chaque alias
                        developpe (un alias compte la taille de sa cible) ;
    MAX_NUMBER_CHARS    caracteres d'un nombre YAML (scalaire resolu en
                        entier ou en flottant, etiquette !!int / !!float
                        comprise ; nombre livre le plus long : 4).
    Cle de fusion `<<` (ou etiquette !!merge) : toujours refusee, aucun
    manifeste n'en a besoin. Alias recursif (`&a [*a]`) : refuse.

Les ancres et alias ordinaires restent admis : seuls leurs effets
(developpement, recursion, nombre) sont bornes. Tout parcours de l'objet
obtenu est borne par MAX_NODES et MAX_SCALAR_CHARS.

Cout de la lecture : lineaire en la taille du texte (PyYAML en Python pur :
quelques secondes au pire pour MAX_MANIFEST_BYTES), a une exception pres que
MAX_NUMBER_CHARS ferme. La conversion d'un entier sexagesimal YAML 1.1
(`1:2:3`, base 60) est QUADRATIQUE en sa longueur : chaque chiffre multiplie
un entier qui grandit (`1:1:...:1` de 256 Kio : ~4 s par lecture, et le
manifeste est lu deux fois par candidat). Un hexadecimal ou un binaire geant
donnait de meme un entier de centaines de milliers de bits. Le nombre trop
long est refuse a la composition, avant toute conversion.
"""
from __future__ import annotations

import os
from typing import Any

import yaml
from yaml.nodes import MappingNode, Node, ScalarNode, SequenceNode

MAX_MANIFEST_BYTES = 256 * 1024
MAX_ALIASES = 100
MAX_DEPTH = 64
MAX_NODES = 50_000
MAX_SCALAR_CHARS = 1024 * 1024
MAX_NUMBER_CHARS = 256

_MERGE_TAG = "tag:yaml.org,2002:merge"
# Etiquettes resolues des nombres (implicites ou explicites) : leur
# conversion par SafeConstructor n'est lineaire que pour un texte court.
_NUMBER_TAGS = frozenset({"tag:yaml.org,2002:int", "tag:yaml.org,2002:float"})


class ManifestYamlError(ValueError, yaml.YAMLError):
    """manifest.yaml refuse par une borne de lecture (message court, sans
    jamais recopier l'entree)."""


class _BoundedSafeLoader(yaml.SafeLoader):
    """SafeLoader dont la composition compte ce que coute le document une
    fois les alias developpes, et refuse les cles de fusion."""

    def __init__(self, stream: str) -> None:
        super().__init__(stream)
        self._aliases = 0
        self._depth = 0
        # id(noeud) -> (noeuds, caracteres) une fois les alias developpes.
        # Un noeud ancre en cours de composition n'y est pas encore : un
        # alias vers lui est recursif.
        self._weights: dict[int, tuple[int, int]] = {}

    def compose_node(self, parent: Node | None, index: Any) -> Node:
        if self.check_event(yaml.AliasEvent):
            self._aliases += 1
            if self._aliases > MAX_ALIASES:
                raise ManifestYamlError(f"trop d'alias YAML (plus de {MAX_ALIASES})")
            node = super().compose_node(parent, index)
            if id(node) not in self._weights:
                raise ManifestYamlError("alias YAML recursif interdit")
            return node
        self._depth += 1
        if self._depth > MAX_DEPTH:
            raise ManifestYamlError(f"imbrication YAML trop profonde (plus de {MAX_DEPTH})")
        try:
            node = super().compose_node(parent, index)
        finally:
            self._depth -= 1
        self._weigh(node)
        return node

    def _weigh(self, node: Node) -> None:
        nodes, chars = 1, 0
        if isinstance(node, ScalarNode):
            chars = len(node.value)
            # Etiquette deja resolue a la composition ; la conversion n'a lieu
            # qu'une fois tout le document compose.
            if node.tag in _NUMBER_TAGS and chars > MAX_NUMBER_CHARS:
                raise ManifestYamlError(
                    f"nombre YAML trop long (plus de {MAX_NUMBER_CHARS} caracteres)")
        elif isinstance(node, SequenceNode):
            for child in node.value:
                n, c = self._weights[id(child)]
                nodes, chars = nodes + n, chars + c
        elif isinstance(node, MappingNode):
            for key, value in node.value:
                if key.tag == _MERGE_TAG:
                    raise ManifestYamlError("cle de fusion YAML '<<' interdite")
                for child in (key, value):
                    n, c = self._weights[id(child)]
                    nodes, chars = nodes + n, chars + c
        if nodes > MAX_NODES:
            raise ManifestYamlError(
                f"manifeste YAML trop gros une fois les alias developpes "
                f"(plus de {MAX_NODES} noeuds)")
        if chars > MAX_SCALAR_CHARS:
            raise ManifestYamlError(
                f"manifeste YAML trop gros une fois les alias developpes "
                f"(plus de {MAX_SCALAR_CHARS} caracteres)")
        self._weights[id(node)] = (nodes, chars)


def _too_big() -> ManifestYamlError:
    return ManifestYamlError(
        f"manifest.yaml trop volumineux (plus de {MAX_MANIFEST_BYTES // 1024} Kio)")


def load_manifest_yaml(text: str) -> Any:
    """Objet Python d'un manifest.yaml, comme yaml.SafeLoader, avec bornes.

    Leve ManifestYamlError (borne, valeur hors limites) ou une autre
    yaml.YAMLError (syntaxe). Voir le docstring du module."""
    if not isinstance(text, str):
        raise ManifestYamlError("manifest.yaml : texte attendu")
    # len() d'abord : l'encodage ne porte jamais sur un texte demesure.
    if (len(text) > MAX_MANIFEST_BYTES
            or len(text.encode("utf-8", "surrogatepass")) > MAX_MANIFEST_BYTES):
        raise _too_big()
    loader = _BoundedSafeLoader(text)
    try:
        return loader.get_single_data()
    except ManifestYamlError:
        raise
    except (ValueError, OverflowError) as exc:
        # Date impossible (`2026-02-30`)... Ceinture : un entier decimal ne
        # depasse plus la limite de conversion str -> int (MAX_NUMBER_CHARS).
        raise ManifestYamlError(
            f"valeur hors limites dans le manifeste ({type(exc).__name__})") from exc
    finally:
        loader.dispose()


def load_manifest_file(path: str | os.PathLike[str]) -> Any:
    """Lit un manifest.yaml (au plus MAX_MANIFEST_BYTES octets) puis
    load_manifest_yaml. Voir le docstring du module."""
    with open(path, "rb") as fh:
        data = fh.read(MAX_MANIFEST_BYTES + 1)
    if len(data) > MAX_MANIFEST_BYTES:
        raise _too_big()
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise ManifestYamlError("manifest.yaml n'est pas en UTF-8 valide") from None
    # Fins de ligne universelles, comme Path.read_text.
    return load_manifest_yaml(text.replace("\r\n", "\n").replace("\r", "\n"))
