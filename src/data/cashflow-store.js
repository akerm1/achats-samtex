/* ------------------------------------------------------------------ */
/* CashFlow Store — état, persistance, synchronisation                    */
/* ------------------------------------------------------------------ */

import { storage } from '../core/storage.js'
import { toast } from '../core/feedback.js'
import { round2, uid } from '../core/utils.js'
import {
  emptyCashFlow,
  mergeCashFlow,
  normalizeCashFlow,
  normalizePerson,
  normalizeTransfer,
} from './cashflow-model.js'
import { DELETED, mark, snapshot, stampFor, without } from './deletions.js'

const KEY = 'purchase-gros-cashflow-v1'

let state = loadLocal()

/* Load from local storage */
function loadLocal() {
  const raw = storage.get(KEY, null)
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return normalizeCashFlow(raw)
  }
  return emptyCashFlow()
}

/* Persist to local storage */
function persist() {
  try {
    storage.set(KEY, state)
  } catch (error) {
    console.error('Failed to persist cashflow:', error)
  }
}

/* Subscriptions */
const listeners = new Set()

export function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit() {
  for (const fn of [...listeners]) {
    try {
      fn(state)
    } catch (error) {
      console.error('Error in cashflow listener:', error)
    }
  }
}

/* ------------------------------------------------------------------ */
/* Public API - State Access                                          */
/* ------------------------------------------------------------------ */

export function getCashFlow() {
  return { ...state }
}

export function getSnapshot() {
  return {
    persons: state.persons.map(p => ({ ...p })),
    transfers: state.transfers.map(t => ({ ...t })),
    settings: { ...state.settings },
  }
}

/** Vrai si l'appareil porte une caisse qui mérite d'être publiée. */
export function hasData() {
  return Boolean(state.persons.length || state.transfers.length)
}

/* ------------------------------------------------------------------ */
/* Persons Management                                                 */
/* ------------------------------------------------------------------ */

function findPerson(id) {
  return state.persons.find(p => p.id === id) || null
}

export function addPerson(input = {}) {
  const person = normalizePerson({ ...input, id: input.id || uid('person') })
  state = {
    ...state,
    persons: [...state.persons, person],
  }
  persist()
  emit()
  return person
}

export function updatePerson(id, changes = {}) {
  const current = findPerson(id)
  if (!current) return null
  const next = normalizePerson({ ...current, ...changes, id: current.id })
  state = {
    ...state,
    persons: state.persons.map(p => (p.id === id ? next : p)),
  }
  persist()
  emit()
  return next
}

/**
 * Crédit externe : un montant reçu par une personne, hors transfert entre
 * deux personnes. `person.balance` est la source de vérité (voir le modèle) :
 * on l'augmente ici, sans créer de transfert à rejouer ensuite.
 */
export function creditPerson(id, amount) {
  const person = findPerson(id)
  const value = round2(amount)
  if (!person || !Number.isFinite(value) || value <= 0) return null

  person.balance = round2((person.balance || 0) + value)
  person.updatedAt = new Date().toISOString()
  state = {
    ...state,
    persons: state.persons.map((p) => (p.id === id ? person : p)),
  }
  persist()
  emit()
  toast(`${value} ${state.settings.currency} ajoutés à ${person.name}.`, { type: 'ok' })
  return person
}

/**
 * Variation groupée des soldes — une recette répartie sur plusieurs
 * personnes applique ses parts en une seule écriture. `deltas` :
 * `[{ personId, delta }]` (delta négatif pour annuler une répartition).
 * Pas de toast : l'appelant raconte déjà l'action.
 */
export function applySplitDeltas(deltas = []) {
  const byPerson = new Map()
  for (const item of deltas) {
    const value = round2(item?.delta)
    if (!item?.personId || !Number.isFinite(value) || value === 0) continue
    byPerson.set(item.personId, round2((byPerson.get(item.personId) || 0) + value))
  }
  if (!byPerson.size) return false

  let changed = false
  for (const [personId, delta] of byPerson) {
    const person = findPerson(personId)
    if (!person) continue
    person.balance = round2((person.balance || 0) + delta)
    person.updatedAt = new Date().toISOString()
    changed = true
  }
  if (!changed) return false

  state = { ...state, persons: state.persons.map((p) => findPerson(p.id) || p) }
  persist()
  emit()
  return true
}

export function deletePerson(id) {
  const index = state.persons.findIndex(p => p.id === id)
  if (index < 0) return null
  
  const person = state.persons[index]
  /* Les pierres tombales voyagent : sans elles, la personne (et ses
     transferts) reviendrait à la fusion suivante. */
  mark(DELETED.cashPersons, id, stampFor(person))
  mark(DELETED.cashTransfers, state.transfers
    .filter(t => t.from === id || t.to === id)
    .map(t => t.id)
    .filter(Boolean), stampFor(state.transfers))
  
  // Supprimer les transferts liés à cette personne
  state = {
    ...state,
    persons: state.persons.filter(p => p.id !== id),
    transfers: state.transfers.filter(
      t => t.from !== id && t.to !== id
    ),
  }
  persist()
  emit()
  return { person, index }
}

/* ------------------------------------------------------------------ */
/* Transfers Management                                               */
/* ------------------------------------------------------------------ */

function findTransfer(id) {
  return state.transfers.find(t => t.id === id) || null
}

export function addTransfer(input = {}) {
  const transfer = normalizeTransfer({
    ...input,
    id: input.id || uid('transfer'),
  })
  
  // Mettre à jour les soldes des personnes
  const fromPerson = findPerson(transfer.from)
  const toPerson = findPerson(transfer.to)
  
  if (fromPerson) {
    fromPerson.balance = round2((fromPerson.balance || 0) - (transfer.amount || 0))
  }
  if (toPerson) {
    toPerson.balance = round2((toPerson.balance || 0) + (transfer.amount || 0))
  }
  
  state = {
    ...state,
    persons: state.persons.map(p => {
      const updated = findPerson(p.id)
      return updated || p
    }),
    transfers: [...state.transfers, transfer],
  }
  
  persist()
  emit()
  toast(`Transfert de ${transfer.amount} ${state.settings.currency} effectué`, { type: 'ok' })
  return transfer
}

export function updateTransfer(id, changes = {}) {
  const current = findTransfer(id)
  if (!current) return null
  
  const next = normalizeTransfer({ ...current, ...changes, id: current.id })
  /* Annuler l'ancien transfert puis appliquer le nouveau : couvre à la fois
     un changement de montant et un changement d'expéditeur/destinataire. */
  const contribution = (transfer, personId) =>
    (transfer.to === personId ? transfer.amount : 0) -
    (transfer.from === personId ? transfer.amount : 0)
  const touched = new Set([current.from, current.to, next.from, next.to].filter(Boolean))
  for (const personId of touched) {
    const person = findPerson(personId)
    if (person) {
      person.balance = round2(
        (person.balance || 0) - contribution(current, personId) + contribution(next, personId),
      )
    }
  }
  
  state = {
    ...state,
    persons: state.persons.map(p => {
      const updated = findPerson(p.id)
      return updated || p
    }),
    transfers: state.transfers.map(t => (t.id === id ? next : t)),
  }
  
  persist()
  emit()
  return next
}

export function deleteTransfer(id) {
  const index = state.transfers.findIndex(t => t.id === id)
  if (index < 0) return null
  
  const transfer = state.transfers[index]
  
  /* Pierre tombale : la suppression doit voyager avec le document. */
  mark(DELETED.cashTransfers, id, stampFor(transfer))
  
  // Restaurer les soldes des personnes
  if (transfer.from) {
    const fromPerson = findPerson(transfer.from)
    if (fromPerson) {
      fromPerson.balance = round2((fromPerson.balance || 0) + (transfer.amount || 0))
    }
  }
  if (transfer.to) {
    const toPerson = findPerson(transfer.to)
    if (toPerson) {
      toPerson.balance = round2((toPerson.balance || 0) - (transfer.amount || 0))
    }
  }
  
  state = {
    ...state,
    transfers: state.transfers.filter(t => t.id !== id),
    persons: state.persons.map(p => {
      const updated = findPerson(p.id)
      return updated || p
    }),
  }
  
  persist()
  emit()
  return { transfer, index }
}

/* ------------------------------------------------------------------ */
/* Synchronisation                                                     */
/* ------------------------------------------------------------------ */

/** Applique au local les pierres tombales apprises du distant. */
export function applyDeletions(map = snapshot()) {
  const persons = without(map, DELETED.cashPersons, state.persons)
  const transfers = without(map, DELETED.cashTransfers, state.transfers)
  if (persons.length === state.persons.length && transfers.length === state.transfers.length) {
    return false
  }
  state = { ...state, persons, transfers }
  persist()
  emit()
  return true
}

/**
 * Adopte l'état distant. Le filtre passe avant la normalisation : une ligne
 * sans `updatedAt` serait datée à l'instant et battrait sa pierre tombale.
 */
export function applyRemoteCashFlow(incoming) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return false
  /* Fusion, pas remplacement : un document distant plus ancien ne doit pas
     faire disparaître une personne ou un transfert saisi ici. */
  const next = mergeCashFlow(state, incoming, snapshot())
  if (JSON.stringify(next) === JSON.stringify(state)) return false
  state = next
  persist()
  emit()
  return true
}

/* ------------------------------------------------------------------ */
/* Settings Management                                                */
/* ------------------------------------------------------------------ */

export function setSettings(patch = {}) {
  state = {
    ...state,
    settings: { ...state.settings, ...patch },
  }
  persist()
  emit()
  return state.settings
}

/* ------------------------------------------------------------------ */
/* Import/Export                                                      */
/* ------------------------------------------------------------------ */

export function importCashFlow(data, { mode = 'merge' } = {}) {
  if (!data || typeof data !== 'object') return { added: 0, updated: 0 }
  
  if (mode === 'replace') {
    state = normalizeCashFlow(data)
    persist()
    emit()
    return {
      added: state.persons.length + state.transfers.length,
      updated: 0,
    }
  }
  
  // Merge mode : union par `id`, l'entrant gagne — réimporter le même
  // fichier ne doit pas dupliquer les personnes ni les transferts.
  const merged = mergeCashFlow(state, data)
  const addedPersons = merged.persons.filter(
    (p) => !state.persons.find((existing) => existing.id === p.id),
  ).length
  const addedTransfers = merged.transfers.filter(
    (t) => !state.transfers.find((existing) => existing.id === t.id),
  ).length

  state = merged

  persist()
  emit()
  return { added: addedPersons + addedTransfers, updated: 0 }
}

/* ------------------------------------------------------------------ */
/* Seeding - Create default persons                                  */
/* ------------------------------------------------------------------ */

export function seedDefaultPersons() {
  if (state.persons.length > 0) return state.persons
  
  const defaultPersons = ['Moh', 'Salim', 'Hakima'].map(name => ({
    id: `person_${name.toLowerCase()}`,
    name,
    balance: 0,
  }))
  
  state = {
    ...state,
    persons: defaultPersons,
  }
  persist()
  emit()
  return state.persons
}