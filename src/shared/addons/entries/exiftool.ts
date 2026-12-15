// v2.0 — Add-on « exiftool » (métadonnées d'une image du tableau ; aucun réseau).
//
// Entrée 'imageBytes' : le renderer envoie les OCTETS de l'image (≤ 50 Mo) ; le main
// les écrit dans un dossier temporaire neuf sous un nom fixe (extension déduite des
// octets magiques) et passe ce chemin via {inputFile}. Ces images ayant été
// RÉENCODÉES à l'import (métadonnées perdues), `fileRun` ajoute « Analyser un
// fichier… » : le main ouvre un dialogue natif, copie le fichier ORIGINAL choisi
// (≤ 200 Mo, extension de la liste) sous `input.<ext>` et l'analyse de même.
//
// Version et empreintes vérifiées le 2026-11-09 :
//  - 13.61 = version de production annoncée sur https://exiftool.org/ ;
//  - sha256 = ceux publiés dans https://exiftool.org/checksums-13.61.txt, recalculés
//    sur les fichiers réellement téléchargés depuis les URL ci-dessous (identiques) ;
//  - URL SourceForge VERSIONNÉES : exiftool.org ne garde que la dernière version,
//    SourceForge conserve toutes les publications (projet « exiftool » de P. Harvey).
//    L'archive de tag GitHub (codeload) n'est pas retenue : son contenu octet par
//    octet n'est pas garanti stable par GitHub (empreinte susceptible de changer).
//
// Windows : paquet officiel 64 bits (Perl Strawberry embarqué dans exiftool_files/,
// 629 entrées, ~35 Mo extraits). L'exe s'appelle « exiftool(-k).exe » : le « -k » du
// nom ajoute une pause en fin d'exécution. Vérifié dans exiftool_files/exiftool.pl
// (sub Exit) : sans Term::ReadKey (absent du paquet), la pause écrit
// « -- press ENTER -- » sur STDERR puis lit <STDIN> ; le main lance l'outil avec
// stdin = 'ignore' (périphérique nul) → fin de fichier immédiate, aucun blocage, et
// stdout (le JSON) n'est pas pollué ; le code de sortie est conservé (exit shift).
//
// Linux : tarball Image-ExifTool (script Perl pur) lancé par le `perl` du système
// (launcher: 'perl'). Perl est présent sur la quasi-totalité des distributions ;
// s'il manque, le contrôle `-ver` échoue → erreur d'installation « smoke-failed ».
//
// Argv : -j (JSON) -G1 (préfixe « Groupe:Tag ») -a (doublons) -n (valeurs brutes :
// coordonnées décimales) ; « -api geolocation=1 » ajoute la ville la plus proche des
// coordonnées GPS depuis la base geonames EMBARQUÉE (Geolocation.dat, aucun réseau) ;
// « -charset filename=utf8 » : chemin temporaire pouvant contenir un nom d'utilisateur
// non ASCII sous Windows ; « -- » avant le fichier (fin des options, défense en
// profondeur : le chemin vient du main et est absolu).
import type { AddonCatalogEntry } from '../types'

export const exiftool: AddonCatalogEntry = {
  id: 'exiftool',
  slug: 'addon_exiftool',
  name: 'ExifTool',
  version: '13.61',
  repo: 'https://github.com/exiftool/exiftool',
  license: 'Artistic-1.0-Perl OR GPL-1.0-or-later',
  install: {
    type: 'binary',
    assets: {
      'win32-x64': {
        url: 'https://sourceforge.net/projects/exiftool/files/exiftool-13.61_64.zip/download',
        sha256: 'ab75b37515385a753aa60a58f68ffffe1ff81e43b319df9540978fb19e0580e5',
        archive: 'zip',
        exe: 'exiftool-13.61_64/exiftool(-k).exe'
      },
      'linux-x64': {
        url: 'https://sourceforge.net/projects/exiftool/files/Image-ExifTool-13.61.tar.gz/download',
        sha256: 'df7f42c14b4f58a60bec39feae0ee9593000ee27e44920d2b0a21c6627de0baa',
        archive: 'tar.gz',
        exe: 'Image-ExifTool-13.61/exiftool',
        launcher: 'perl'
      }
    },
    // Téléchargements : 11,2 Mo (zip) / 7,9 Mo (tar.gz) ; extraits : ~35 / ~33 Mo.
    maxDownloadBytes: 32 * 1024 * 1024,
    maxExtractedBytes: 128 * 1024 * 1024,
    smokeArgv: ['-ver']
  },
  input: 'imageBytes',
  // « Analyser un fichier… » : fichier ORIGINAL (métadonnées intactes, contrairement
  // à l'image du tableau, réencodée à l'import). Copié par le main dans le dossier de
  // travail sous `input.<ext>` ; formats courants lus par ExifTool.
  fileRun: {
    extensions: [
      'jpg', 'jpeg', 'jpe', 'png', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'heic', 'heif', 'avif',
      'dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'orf', 'rw2', 'raf', 'pef', 'srw', 'psd', 'svg',
      'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub',
      'mp4', 'mov', 'm4v', '3gp', 'avi', 'mkv', 'wmv', 'mp3', 'm4a', 'wav', 'flac', 'ogg'
    ],
    maxBytes: 200 * 1024 * 1024
  },
  inputs: ['image'],
  targetRule: 'none',
  targetEndOfOptions: false,
  argv: ['-j', '-G1', '-a', '-n', '-api', 'geolocation=1', '-charset', 'filename=utf8', '--', '{inputFile}'],
  output: { parser: 'exiftool', files: [] },
  timeoutMs: 60_000,
  maxFindings: 200,
  risk: 'passive',
  opsecNotice: false,
  contacts: {
    fr: 'Aucun : analyse locale du fichier, sans aucune connexion réseau',
    en: 'None: local analysis of the file, with no network connection at all',
    pl: 'Brak: lokalna analiza pliku, bez żadnego połączenia sieciowego'
  },
  notice: {
    fr: "ExifTool lit les métadonnées de l'image sélectionnée ou d'un fichier original choisi par « Analyser un fichier… » (photo, PDF, document Office, vidéo…) : appareil et numéro de série, dates, coordonnées GPS et ville la plus proche, logiciel, auteur, copyright…) entièrement sur votre poste : aucune donnée n'est envoyée. Une copie temporaire est créée puis supprimée ; le fichier original n'est ni modifié ni ajouté au tableau. Ces métadonnées peuvent être absentes, retirées par les réseaux sociaux ou falsifiées : à recouper. Elles peuvent constituer des données personnelles (RGPD) : ne les traitez que dans un cadre légitime. Outil tiers (licence Artistic/GPL de Perl), téléchargé depuis sa source officielle et vérifié par empreinte ; COSINT ne le redistribue pas. Sous Linux, Perl doit être installé.",
    en: "ExifTool reads the metadata of the selected image or of an original file chosen with “Analyse a file…” (photo, PDF, Office document, video…): camera and serial number, dates, GPS coordinates and nearest city, software, author, copyright…) entirely on your machine: no data is sent. A temporary copy is created and then deleted; the original file is neither modified nor added to the board. This metadata may be missing, stripped by social networks or forged: cross-check it. It may be personal data (GDPR): only process it for a legitimate purpose. Third-party tool (Perl Artistic/GPL licence), downloaded from its official source and checked by hash; COSINT does not redistribute it. On Linux, Perl must be installed.",
    pl: 'ExifTool odczytuje metadane wybranego obrazu lub oryginalnego pliku wskazanego przez „Analizuj plik…” (zdjęcie, PDF, dokument Office, wideo…): aparat i numer seryjny, daty, współrzędne GPS i najbliższe miasto, oprogramowanie, autor, prawa autorskie…) w całości na Twoim komputerze: żadne dane nie są wysyłane. Tworzona jest tymczasowa kopia, która jest następnie usuwana; oryginalny plik nie jest modyfikowany ani dodawany do tablicy. Metadane mogą być nieobecne, usunięte przez serwisy społecznościowe lub sfałszowane: należy je weryfikować. Mogą stanowić dane osobowe (RODO): przetwarzaj je wyłącznie w uzasadnionym celu. Narzędzie zewnętrzne (licencja Artistic/GPL Perla), pobrane z oficjalnego źródła i sprawdzone skrótem; COSINT go nie rozpowszechnia. W systemie Linux wymagany jest Perl.'
  },
  approxSizeMb: 35,
  notes:
    'Binaire vérifié : sha256 publiés par exiftool.org (checksums-13.61.txt) = fichiers téléchargés. Windows : « exiftool(-k).exe » conservé tel quel (pause -k inoffensive avec stdin nul, message sur stderr). Linux : nécessite perl du système.'
}
