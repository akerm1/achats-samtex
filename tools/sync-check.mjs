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

console.log('Sync GitHub : 5xx passagères OK (3 vérifications)')
