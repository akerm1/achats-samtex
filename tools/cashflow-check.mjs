#!/usr/bin/env node
/* Vérification minimale des transferts de caisse : node tools/cashflow-check.mjs */

import assert from 'node:assert/strict'

const el = () => ({
  setAttribute() {}, remove() {}, appendChild() {}, querySelector: () => null,
  addEventListener() {}, children: [], firstElementChild: null,
})
globalThis.document = { querySelector: () => null, createElement: el, body: { appendChild() {} } }

const { addPerson, addTransfer, updateTransfer, deleteTransfer, getCashFlow } =
  await import('../src/data/cashflow-store.js')
const { calculatePersonBalances } = await import('../src/data/cashflow-model.js')

const alice = addPerson({ name: 'Alice', balance: 50 })
const bob = addPerson({ name: 'Bob', balance: 0 })
const balances = () => {
  const { persons, transfers } = getCashFlow()
  return Object.fromEntries(
    calculatePersonBalances(persons, transfers).map((p) => [p.name, p.currentBalance]),
  )
}

assert.deepEqual(balances(), { Alice: 50, Bob: 0 })

/* Un transfert qui vide le solde doit afficher 0, pas -50. */
const t = addTransfer({ from: alice.id, to: bob.id, amount: 50 })
assert.deepEqual(balances(), { Alice: 0, Bob: 50 })

/* Modifier le montant réajuste les deux personnes. */
updateTransfer(t.id, { amount: 20 })
assert.deepEqual(balances(), { Alice: 30, Bob: 20 })

/* Changer l'expéditeur et le destinataire annule puis réapplique. */
updateTransfer(t.id, { from: bob.id, to: alice.id, amount: 20 })
assert.deepEqual(balances(), { Alice: 70, Bob: -20 })

/* Supprimer restaure l'état initial. */
deleteTransfer(t.id)
assert.deepEqual(balances(), { Alice: 50, Bob: 0 })

console.log('Caisse : transferts OK (5 vérifications)')
