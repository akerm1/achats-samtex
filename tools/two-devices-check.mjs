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

/* Une lecture distante plus pauvre que le local ne doit rien effacer :
   c'est le second chemin par lequel une saisie disparaissait au refresh. */
const expenses = await import('../src/data/expenses-store.js')
const cashflow = await import('../src/data/cashflow-store.js')
const { mergeCashFlow } = await import('../src/data/cashflow-model.js')
expenses.addCategory({ id: 'cat-local', name: 'Local' })
expenses.addExpense({ id: 'exp-local', date: '2026-12-10', amount: 10 })
expenses.addInvestment({ id: 'inv-local', date: '2026-12-10', amount: 10 })
expenses.addRevenue({ id: 'rev-local', date: '2026-12-10', amount: 10 })
cashflow.addPerson({ id: 'person-local', name: 'Local', balance: 0 })
expenses.applyRemoteExpenses({ categories: [], expenses: [], investments: [], revenues: [], settings: {} })
cashflow.applyRemoteCashFlow({ persons: [], transfers: [], settings: {} })
const local = expenses.getExpenses()
for (const [key, id] of [
  ['categories', 'cat-local'], ['expenses', 'exp-local'],
  ['investments', 'inv-local'], ['revenues', 'rev-local'],
]) {
  assert.ok(local[key].some((item) => item.id === id), `la lecture distante a effacé ${key}`)
}
assert.ok(
  cashflow.getCashFlow().persons.some((p) => p.id === 'person-local'),
  'la lecture distante a effacé une personne locale',
)
const transfers = mergeCashFlow(
  { persons: [], transfers: [{ id: 'transfer-local', amount: 5 }], settings: {} },
  { persons: [], transfers: [], settings: {} },
).transfers
assert.ok(transfers.some((t) => t.id === 'transfer-local'), 'la lecture distante a effacé un transfert local')

console.log('Deux appareils : écriture fusionnée et lecture non destructive OK')
