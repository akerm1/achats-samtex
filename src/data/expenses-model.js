/* ------------------------------------------------------------------ */
/* Dépenses — modèle pur (catégories, normalisation, calculs)          */
/* ------------------------------------------------------------------ */

import { round2, toNumber, uid } from '../core/utils.js'
import { DELETED, without } from './deletions.js'

/** Catégories de dépenses par défaut (modifiables par l'utilisateur). */
export const DEFAULT_EXPENSE_CATEGORIES = [
  { id: 'rent', label: 'Loyer', icon: 'home', color: '#e53935', defaultAmount: 0 },
  { id: 'labor', label: 'Main d\'œuvre', icon: 'users', color: '#1e88e5', defaultAmount: 0 },
  { id: 'tools', label: 'Outils', icon: 'tool', color: '#43a047', defaultAmount: 0 },
  { id: 'gas', label: 'Gaz', icon: 'flame', color: '#fb8c00', defaultAmount: 0 },
  { id: 'car', label: 'Voiture', icon: 'car', color: '#6d4c41', defaultAmount: 0 },
  { id: 'transfer', label: 'Transfert d\'argent', icon: 'send', color: '#7b1fa2', defaultAmount: 0 },
]

export const CATEGORY_KEYS = DEFAULT_EXPENSE_CATEGORIES.map((c) => c.id)

/** Catégorie virtuelle « Factures » : elle raspe la somme des factures du shop
    dans les dépenses, sans double-comptabilisation (les factures ont leur
    propre écran). Elle n'est pas modifiable : ni son icône, ni son libellé. */
export const BILLS_CATEGORY_ID = 'bills'
export const BILLS_CATEGORY_META = { id: BILLS_CATEGORY_ID, label: 'Factures', icon: 'receipt', color: '#f59e0b', isDefault: true }

/** Normalise une catégorie (tolérant aux données existantes). */
export function normalizeCategory(raw = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    ...source,
    id: String(source.id || uid('cat')),
    label: String(source.label ?? '').trim() || 'Sans nom',
    icon: source.icon || 'tag',
    color: source.color || '#757575',
    defaultAmount: toNumber(source.defaultAmount) ?? 0,
    isDefault: Boolean(source.isDefault),
    order: Number.isInteger(source.order) ? source.order : 999,
    createdAt: source.createdAt || new Date().toISOString(),
    updatedAt: source.updatedAt || new Date().toISOString(),
  }
}

/** Normalise la liste des catégories. Une liste existante est respectée
    telle quelle : supprimer « Gaz » ne doit pas le faire réapparaître au
    prochain chargement. */
export function normalizeCategoryList(list) {
  if (!Array.isArray(list)) return [...DEFAULT_EXPENSE_CATEGORIES].map(normalizeCategory)
  return list
    .filter((item) => item && typeof item === 'object')
    .map(normalizeCategory)
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'fr'))
}

/** Normalise une dépense. */
export function normalizeExpense(raw = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const amount = toNumber(source.amount)
  const date = String(source.date ?? '').trim()
  return {
    ...source,
    id: String(source.id || uid('exp')),
    categoryId: String(source.categoryId ?? '').trim(),
    amount: amount !== null ? round2(amount) : null,
    date: date || new Date().toISOString().slice(0, 10),
    note: String(source.note ?? '').trim(),
    isTransfer: Boolean(source.isTransfer),
    linkedInvestmentId: source.linkedInvestmentId || null,
    createdAt: source.createdAt || new Date().toISOString(),
    updatedAt: source.updatedAt || new Date().toISOString(),
  }
}

export const normalizeExpenseList = (list) => {
  if (!Array.isArray(list)) return []
  return list.filter((item) => item && typeof item === 'object').map(normalizeExpense)
}

/** Normalise un investissement (pour liaison avec transferts). */
export function normalizeInvestment(raw = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const amount = toNumber(source.amount)
  const remaining = toNumber(source.remaining)
  return {
    ...source,
    id: String(source.id || uid('inv')),
    name: String(source.name ?? '').trim() || 'Investissement',
    amount: amount !== null ? round2(amount) : 0,
    remaining: remaining !== null ? round2(remaining) : (amount !== null ? round2(amount) : 0),
    note: String(source.note ?? '').trim(),
    createdAt: source.createdAt || new Date().toISOString(),
    updatedAt: source.updatedAt || new Date().toISOString(),
  }
}

export const normalizeInvestmentList = (list) => {
  if (!Array.isArray(list)) return []
  return list.filter((item) => item && typeof item === 'object').map(normalizeInvestment)
}

/** Répartition d'une recette sur la caisse des personnes. */
export function normalizeCashSplits(list) {
  if (!Array.isArray(list)) return []
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      personId: String(item.personId ?? '').trim(),
      amount: round2(toNumber(item.amount) || 0),
    }))
    .filter((item) => item.personId && item.amount > 0)
}

/** Normalise une recette (revenu quotidien). */
export function normalizeRevenue(raw = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const amount = toNumber(source.amount)
  return {
    ...source,
    id: String(source.id || uid('rev')),
    date: String(source.date ?? '').trim() || new Date().toISOString().slice(0, 10),
    amount: amount !== null ? round2(amount) : 0,
    note: String(source.note ?? '').trim(),
    /* Parts versées à la caisse des personnes (`[]` = recette non répartie). */
    cashSplits: normalizeCashSplits(source.cashSplits),
    createdAt: source.createdAt || new Date().toISOString(),
    updatedAt: source.updatedAt || new Date().toISOString(),
  }
}

export const normalizeRevenueList = (list) => {
  if (!Array.isArray(list)) return []
  return list.filter((item) => item && typeof item === 'object').map(normalizeRevenue)
}

/** Réglages par défaut des dépenses. La devise est le dinar algérien,
    affiché « DA » (voir `formatMoney`). */
export const DEFAULT_EXPENSE_SETTINGS = {
  currency: 'DZD',
  autoDeductTransfer: true,
}

/** Normalise les réglages et migre l'ancienne devise « MAD » vers « DZD ». */
export function normalizeExpenseSettings(raw = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const settings = { ...DEFAULT_EXPENSE_SETTINGS, ...source }
  const code = String(settings.currency || 'DZD').toUpperCase()
  /* L'application n'a qu'une devise : on remplace l'ancien dirham et tout
     code invalide, sans jamais laisser un montant sans sigle. */
  settings.currency = code === 'MAD' || !/^[A-Z]{3}$/.test(code) ? 'DZD' : code
  return settings
}

/** État par défaut des dépenses. */
export function emptyExpenses() {
  return {
    categories: [...DEFAULT_EXPENSE_CATEGORIES].map(normalizeCategory),
    expenses: [],
    investments: [],
    revenues: [],
    settings: { ...DEFAULT_EXPENSE_SETTINGS },
  }
}

/** Fusionne deux états de dépenses (pour sync/sauvegarde).
 *  @param {object|null} deleted registre des pierres tombales ; une dépense,
 *  une catégorie, un investissement ou une recette supprimé sur un autre
 *  appareil ne doit pas revenir par l'union. */
export function mergeExpenses(current, incoming, deleted = null) {
  const base = normalizeExpenses(current)
  const other = incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {}
  const result = { ...base }
  let added = 0
  let updated = 0

  const mergeById = (arr, incomingArr, normalize, collection) => {
    const map = new Map((arr || []).map((item) => [item.id, item]))
    let a = 0
    let u = 0
    for (const item of incomingArr || []) {
      if (!item || typeof item !== 'object') continue
      const existing = map.get(item.id)
      if (existing) {
        /* Pas de `updatedAt` réécrit : la date d'une vraie modification doit
           rester comparable aux pierres tombales (voir `backup.js`). */
        map.set(item.id, { ...existing, ...item })
        u += 1
      } else {
        map.set(item.id, normalize(item))
        a += 1
      }
    }
    const list = deleted ? without(deleted, collection, [...map.values()]) : [...map.values()]
    return { list, added: a, updated: u }
  }

  const catMerge = mergeById(base.categories, other.categories, normalizeCategory, DELETED.categories)
  result.categories = catMerge.list
  added += catMerge.added
  updated += catMerge.updated

  const expMerge = mergeById(base.expenses, other.expenses, normalizeExpense, DELETED.expenses)
  result.expenses = expMerge.list
  added += expMerge.added
  updated += expMerge.updated

  const invMerge = mergeById(base.investments, other.investments, normalizeInvestment, DELETED.expenseInvestments)
  result.investments = invMerge.list
  added += invMerge.added
  updated += invMerge.updated

  const revMerge = mergeById(base.revenues, other.revenues, normalizeRevenue, DELETED.revenues)
  result.revenues = revMerge.list
  added += revMerge.added
  updated += revMerge.updated

  if (other.settings && typeof other.settings === 'object') {
    result.settings = normalizeExpenseSettings({ ...base.settings, ...other.settings })
  }

  return { expenses: result, added, updated }
}

export function normalizeExpenses(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    categories: normalizeCategoryList(source.categories),
    expenses: normalizeExpenseList(source.expenses),
    investments: normalizeInvestmentList(source.investments),
    revenues: normalizeRevenueList(source.revenues),
    settings: normalizeExpenseSettings(source.settings),
  }
}

/* ------------------------------------------------------------------ */
/* Calculs                                                             */
/* ------------------------------------------------------------------ */

export function sumByCategory(expenses, categories) {
  const map = new Map()
  for (const cat of categories) map.set(cat.id, { category: cat, total: 0, count: 0 })
  for (const exp of expenses || []) {
    if (exp.amount === null) continue
    const entry = map.get(exp.categoryId) || { category: { id: exp.categoryId, label: exp.categoryId }, total: 0, count: 0 }
    entry.total = round2(entry.total + exp.amount)
    entry.count += 1
    map.set(exp.categoryId, entry)
  }
  return [...map.values()].sort((a, b) => b.total - a.total)
}

export function totalExpenses(expenses) {
  let total = 0
  for (const exp of expenses || []) if (exp.amount !== null) total += exp.amount
  return round2(total)
}

export function totalInvestments(investments) {
  let total = 0
  for (const inv of investments || []) total += inv.amount || 0
  return round2(total)
}

export function remainingInvestments(investments) {
  let total = 0
  for (const inv of investments || []) total += inv.remaining || 0
  return round2(total)
}

export function totalRevenues(revenues, { startDate = '', endDate = '' } = {}) {
  let total = 0
  for (const rev of revenues || []) {
    if (startDate && rev.date < startDate) continue
    if (endDate && rev.date > endDate) continue
    total += rev.amount || 0
  }
  return round2(total)
}

/** Bornes du mois d'une date ISO (aujourd'hui par défaut) : le mois se
    remplit jour après jour, puis repart à zéro le 1er. Les dates sont des
    chaînes « AAAA-MM-JJ » : « -31 » couvre aussi les mois plus courts. */
export function monthRange(isoDate = new Date().toISOString()) {
  const month = String(isoDate).slice(0, 7)
  return { startDate: `${month}-01`, endDate: `${month}-31` }
}

export function revenueByDate(revenues) {
  const map = new Map()
  for (const rev of revenues || []) {
    const key = rev.date
    const current = map.get(key) || { date: key, total: 0, count: 0 }
    current.total = round2(current.total + (rev.amount || 0))
    current.count += 1
    map.set(key, current)
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date))
}

/**
 * Totaux par période « jour » (`MM-JJ`) ou « mois » (`MM`), une ligne par
 * année couverte par les recettes. Exemple : `{ unit: 'month', key: '04' }`
 * donne avril 2025 et avril 2026.
 */
export function revenuePeriods(revenues, periods) {
  const list = Array.isArray(revenues) ? revenues : []
  const dates = list.map((rev) => rev.date).filter(Boolean).sort()
  const minDate = dates[0] || ''
  const maxDate = dates[dates.length - 1] || ''
  const years = [...new Set(dates.map((date) => date.slice(0, 4)))].sort()
  const rows = []
  for (const period of periods || []) {
    if (!period || (period.unit !== 'month' && period.unit !== 'day')) continue
    for (const year of years) {
      /* Une période hors des données ne compte pas : pas de faux 0. */
      const stamp = `${year}-${period.key}`
      const inSpan = period.unit === 'month'
        ? stamp >= minDate.slice(0, 7) && stamp <= maxDate.slice(0, 7)
        : stamp >= minDate && stamp <= maxDate
      if (!inSpan) continue
      let total = 0
      let count = 0
      for (const rev of list) {
        if (rev.date.slice(0, 4) !== year) continue
        const matched = period.unit === 'month'
          ? rev.date.slice(5, 7) === period.key
          : rev.date.slice(5) === period.key
        if (!matched) continue
        total += rev.amount || 0
        count += 1
      }
      rows.push({
        unit: period.unit,
        key: period.key,
        year,
        total: round2(total),
        count,
        days: period.unit === 'month' ? new Date(Number(year), Number(period.key), 0).getDate() : 1,
      })
    }
  }
  return rows
}

/** Écart entre la dernière et la première période de chaque groupe (un mois
    ou un jour comparé sur plusieurs années). `rows` doit venir de
    `revenuePeriods` : les années y sont déjà croissantes dans chaque groupe.
    Renvoie null si aucun groupe ne couvre au moins deux années. */
export function revenueComparisonGap(rows) {
  const groups = new Map()
  for (const row of rows || []) {
    const key = `${row.unit}:${row.key}`
    const list = groups.get(key) || []
    list.push(row)
    groups.set(key, list)
  }
  let first = 0
  let last = 0
  let pairs = 0
  for (const list of groups.values()) {
    if (list.length < 2) continue
    first += list[0].total
    last += list[list.length - 1].total
    pairs += 1
  }
  if (!pairs) return null
  return { gap: round2(last - first), first: round2(first), last: round2(last), pairs }
}

export function expensesByDate(expenses) {
  const map = new Map()
  for (const exp of expenses || []) {
    const key = exp.date
    const current = map.get(key) || { date: key, total: 0, count: 0 }
    if (exp.amount !== null) {
      current.total = round2(current.total + exp.amount)
      current.count += 1
    }
    map.set(key, current)
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export function categoryLabel(categories, categoryId) {
  return categories.find((c) => c.id === categoryId)?.label || categoryId
}

/** Somme des factures, optionnellement filtrées par statut.
    `bills` est la liste brute (elle a déjà été normalisée par `billView`).
    Renvoie { total, paid, pending } en DA. */
export function sumBillsView(bills, { status = 'all' } = {}) {
  let total = 0
  let paid = 0
  let pending = 0
  for (const bill of bills || []) {
    const amount = toNumber(bill?.amount)
    if (amount === null || amount <= 0) continue
    total += amount
    if (bill.status === 'paid') paid += amount
    else pending += amount
  }
  return { total: round2(total), paid: round2(paid), pending: round2(pending) }
}

/** Filtre les factures par statut, pour la catégorie virtuelle « Factures ».
    Même logique que `filterBills` du modèle factures, ici sans dépendance. */
export function filterBillsView(bills, { status = 'all', query = '' } = {}) {
  const needle = String(query ?? '').trim().toLowerCase()
  return (bills || []).filter((bill) => {
    if (status === 'paid' && bill.status !== 'paid') return false
    if (status === 'pending' && bill.status !== 'pending') return false
    if (!needle) return true
    const haystack = [bill?.supplier, bill?.note].join(' ').toLowerCase()
    return needle.split(/\s+/).every((token) => haystack.includes(token))
  })
}

export function categoryIcon(categories, categoryId) {
  return categories.find((c) => c.id === categoryId)?.icon || 'tag'
}

export function categoryColor(categories, categoryId) {
  return categories.find((c) => c.id === categoryId)?.color || '#757575'
}