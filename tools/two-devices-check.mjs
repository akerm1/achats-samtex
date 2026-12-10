#!/usr/bin/env node
/* Deux appareils, un seul products.json : une écriture dont le SHA est à
   jour mais dont la copie locale est périmée ne doit pas effacer la saisie
   de l'autre appareil (constaté sur des factures et des recettes). */

import assert from 'node:assert/strict'
import { normalizeConfig, putRemoteList } from '../src/data/github.js'

const config = normalizeConfig({
  owner: 'akerm1',
  repo: 'achats-test',
  branch: 'main',
  token: 'fake',
})

const remote = {
  version: 8,
  client: '10.5.1',
  updatedAt: new Date().toISOString(),
  settings: null,
  products: [],
  bills: [{ id: 'bill-a', amount: 10 }],
  expenses: null,
  cashflow: null,
  deleted: {},
}
const bytes = new TextEncoder().encode(JSON.stringify(remote))
let binary = ''
bytes.forEach((byte) => { binary += String.fromCharCode(byte) })
const content = btoa(binary)

let published = null
globalThis.fetch = async (url, options = {}) => {
  if (options.method === 'PUT') {
    const body = JSON.parse(options.body)
    published = JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(body.content), (char) => char.charCodeAt(0)),
    ))
    return new Response(JSON.stringify({ content: { sha: 'new-sha' } }), { status: 200 })
  }
  return new Response(JSON.stringify({ content, sha: 'remote-sha' }), { status: 200 })
}

const result = await putRemoteList(
  config, [], 'remote-sha', null, [{ id: 'bill-b', amount: 20 }], null, {}, null,
)
assert.equal(result.ok, true)
const ids = (published?.bills || []).map((bill) => bill.id)
assert.ok(ids.includes('bill-a') && ids.includes('bill-b'), `factures publiées : ${ids.join(', ')}`)
assert.equal(published.bills.length, 2)

console.log('Deux appareils : la publication fusionne le distant avant d’écrire OK')
