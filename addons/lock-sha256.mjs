#!/usr/bin/env node
// v2.0 — Empreinte d'un verrou pip d'add-on, à recopier dans `lockSha256` de
// src/shared/addons/entries/<id>.ts.
//
//   node addons/lock-sha256.mjs addons/locks/<id>.txt
//
// MÊME calcul que lockFileDigest (src/main/addonsCore.ts) : sha256 du texte UTF-8
// normalisé (BOM retiré, CRLF/CR → LF) — l'empreinte ne dépend donc pas de la
// conversion des fins de ligne par git (core.autocrlf).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error('usage: node addons/lock-sha256.mjs <verrou.txt>...')
  process.exit(2)
}
for (const file of files) {
  const text = readFileSync(file, 'utf8').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  console.log(`${createHash('sha256').update(text, 'utf8').digest('hex')}  ${file}`)
}
