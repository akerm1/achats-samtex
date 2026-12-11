#!/usr/bin/env node
/* 5xx GitHub : incident passager, pas une erreur de réglage. */

import assert from 'node:assert/strict'

const { fetchRemoteList, putRemoteList, normalizeConfig } =
  await import('../src/data/github.js')
const config = normalizeConfig({ owner: 'akerm1', repo: 'achats-test', branch: 'main' })

globalThis.fetch = async () =>
  new Response('{}', { status: 500, statusText: 'Internal Server Error' })

const read = await fetchRemoteList(config)
assert.equal(read.ok, false)
assert.equal(read.transient, true)
assert.match(read.message, /momentanément indisponible/)

const write = await putRemoteList(
  { ...config, token: 'fake' }, [], null, null, [], null, null, null,
)
assert.equal(write.ok, false)
assert.equal(write.transient, true)

globalThis.fetch = async () => new Response('{}', { status: 403 })
const rejected = await fetchRemoteList(config)
assert.equal(rejected.transient, undefined)

/* Fichier > 1 Mo : `download_url` est le CDN et peut servir une version
   périmée. La lecture doit passer par l'API brute, sinon la fusion
   « relire avant d'écrire » repart d'un document ancien et efface les
   saisies des autres appareils. */
const bill = (id) => ({ id, supplier: id, amount: 1, date: '2026-12-11' })
const fresh = { version: 8, bills: [bill('recente')], expenses: {} }
const stale = { version: 8, bills: [bill('ancienne')], expenses: {} }
const contentUrl = 'https://api.github.com/repos/akerm1/achats-test/contents/products.json'
let usedDownloadUrl = false
globalThis.fetch = async (url, options = {}) => {
  const accept = options.headers?.Accept || ''
  if (String(url).startsWith(contentUrl) && accept === 'application/vnd.github.raw') {
    return new Response(JSON.stringify(fresh), { status: 200 })
  }
  if (String(url).startsWith(contentUrl)) {
    return new Response(
      JSON.stringify({
        sha: 'blob1',
        size: 2000000,
        download_url: 'https://raw.githubusercontent.com/akerm1/achats-test/main/products.json',
      }),
      { status: 200 },
    )
  }
  usedDownloadUrl = true
  return new Response(JSON.stringify(stale), { status: 200 })
}
const big = await fetchRemoteList(config)
assert.equal(usedDownloadUrl, false)
assert.deepEqual(big.bills.map((item) => item.id), ['recente'])

console.log('Sync GitHub : 5xx passagères et document > 1 Mo à jour OK (4 vérifications)')
