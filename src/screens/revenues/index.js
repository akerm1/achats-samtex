/* ------------------------------------------------------------------ */
/* Écran Recettes — les entrées d'argent du shop                       */
/*                                                                     */
/* Recettes a son propre écran : elle ne se cache plus derrière un      */
/* onglet des Dépenses. L'application ouvre ici, parce que c'est le     */
/* premier chiffre que l'on regarde.                                   */
/*                                                                     */
/* Chaque entrée s'ouvre, se modifie et se supprime depuis la liste.    */
/* La barre « Tri & présentation » range les entrées par jour ou les    */
/* pose à plat, et les trie par date ou par montant.                    */
/* ------------------------------------------------------------------ */

import { esc, formatDate, formatDateFull, formatMoney, periodLabel } from '../../core/utils.js'
import { icon } from '../../ui/icons.js'
import { toolbarHtml, bindToolbar } from '../../ui/toolbar.js'
import * as expModel from '../../data/expenses-model.js'
import * as expStore from '../../data/expenses-store.js'

const SORTS = [
  { value: 'recent', label: 'Plus récentes' },
  { value: 'oldest', label: 'Plus anciennes' },
  { value: 'amount', label: 'Montant élevé' },
]

const COMPARE_UNITS = [
  { value: 'day', label: 'Jour' },
  { value: 'month', label: 'Mois' },
]

const LAYOUTS = [
  { value: 'days', label: 'Par jour', icon: 'calendar' },
  { value: 'list', label: 'Toutes les entrées', icon: 'list' },
]

let host = null
/* Les choix de présentation survivent à la navigation : on retrouve son
   écran comme on l'a laissé. */
let sort = 'recent'
let layout = 'days'
let startDate = ''
let endDate = ''
let compareMode = false
let compareExpanded = new Set() /* mois dont les jours sont dépliés */

/* Sélection multiple : un appui long ouvre le mode, les appuis suivants
   ajoutent ou retirent des lignes. Le total s'affiche en direct. */
let selectedIds = new Set()
let longPressTimer = null

/** Une date « AAAA-MM-JJ » reste locale : midi évite le décalage de fuseau. */
function dayLabel(date) {
  return formatDate(`${String(date || '')}T12:00:00`)
}

function sortedRevenues(revenues) {
  const list = [...revenues]
  if (sort === 'amount') {
    return list.sort((a, b) => (b.amount || 0) - (a.amount || 0) || String(b.date).localeCompare(String(a.date)))
  }
  if (sort === 'oldest') {
    return list.sort((a, b) => String(a.date).localeCompare(String(b.date)) || new Date(a.createdAt) - new Date(b.createdAt))
  }
  return list.sort((a, b) => String(b.date).localeCompare(String(a.date)) || new Date(b.createdAt) - new Date(a.createdAt))
}

/** Regroupe des entrées déjà triées, sans perdre l'ordre choisi. */
function groupByDate(revenues) {
  const groups = new Map()
  for (const revenue of revenues) {
    const group = groups.get(revenue.date) || { date: revenue.date, total: 0, items: [] }
    group.items.push(revenue)
    group.total += revenue.amount || 0
    groups.set(revenue.date, group)
  }
  return [...groups.values()]
}

/** Arbre mois → jours → années : un mois plie ses jours, chaque ligne
    donne le total par année. Les colonnes restent les années. */
export function compareTree(revenues) {
  const years = [...new Set(revenues.map((revenue) => revenue.date?.slice(0, 4)).filter(Boolean))].sort()
  const months = new Map()
  for (const revenue of revenues) {
    const date = revenue.date
    if (!date) continue
    const year = date.slice(0, 4)
    const key = date.slice(5, 7)
    const month = months.get(key) || { key, years: new Map(), days: new Map() }
    month.years.set(year, (month.years.get(year) || 0) + (revenue.amount || 0))
    const day = month.days.get(date.slice(5)) || new Map()
    day.set(year, (day.get(year) || 0) + (revenue.amount || 0))
    month.days.set(date.slice(5), day)
    months.set(key, month)
  }
  return {
    years,
    months: [...months.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((month) => ({
        key: month.key,
        years: month.years,
        days: [...month.days.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, byYear]) => ({ key, years: byYear })),
      })),
  }
}

function header() {
  const { revenues, settings } = expStore.getExpenses()
  const total = expModel.totalRevenues(revenues)
  /* Le mois courant se remplit jour après jour, puis repart à zéro. */
  const monthTotal = expModel.totalRevenues(revenues, expModel.monthRange())
  const days = new Set(revenues.map((revenue) => revenue.date)).size
  const compareTotal = compareMode ? expModel.totalRevenues(revenues) : 0
  /* Total des lignes sélectionnées par appui long, affiché en direct. */
  const selectedTotal = revenues
    .filter((revenue) => selectedIds.has(revenue.id))
    .reduce((sum, revenue) => sum + (revenue.amount || 0), 0)

  return `
    <header class="screen-head">
      <div class="screen-head-main">
        <span class="screen-eyebrow">Entrées du shop</span>
        <h1 class="screen-title text-success">Recettes</h1>
        <p class="screen-sub">
          <strong>${revenues.length}</strong> entrée${revenues.length > 1 ? 's' : ''}
          ${total ? ` · <span class="screen-total text-success">${formatMoney(total, settings.currency)}</span>` : ''}
        </p>
      </div>
      <div class="screen-stats">
        ${selectedIds.size > 0
          ? `<div class="stat stat--selection" data-role="selection-total">
              <span class="stat-label">
                Sélection · ${selectedIds.size}
                <button type="button" class="stat-clear" data-action="clear-selection" aria-label="Effacer la sélection">${icon('x', 12)}</button>
              </span>
              <span class="stat-value text-success">${formatMoney(selectedTotal, settings.currency)}</span>
            </div>`
          : ''
        }
        <div class="stat stat--success" data-role="month-total">
          <span class="stat-label">Ce mois</span>
          <span class="stat-value">${formatMoney(monthTotal, settings.currency)}</span>
        </div>
        <div class="stat stat--success" data-role="total-stats">
          <span class="stat-label">Total · ${days} jour${days > 1 ? 's' : ''}</span>
          <span class="stat-value">${formatMoney(total, settings.currency)}</span>
        </div>
        ${compareMode && revenues.length > 0
          ? `<div class="stat">
              <span class="stat-label">Comparaison</span>
              <span class="stat-value text-primary">${formatMoney(compareTotal, settings.currency)}</span>
            </div>`
          : ''
        }
      </div>
    </header>`
}

function actions() {
  return `
    <div class="section-actions">
      <button type="button" class="btn btn--primary btn--sm" data-action="open-revenue-form">${icon('plus', 14)} Ajouter une recette</button>
      <button type="button" class="btn btn--secondary btn--sm" data-action="open-revenue-quick">${icon('zap', 14)} Saisie rapide</button>
    </div>`
}

function toolbar() {
  return toolbarHtml({
    id: 'revenues-sort',
    prefix: 'set-revenues',
    sort,
    sortOptions: SORTS,
    layout,
    layouts: LAYOUTS,
    compareUnits: COMPARE_UNITS,
    compareMode,
    comparePanel: false,
    dateFilter: true,
    startDate,
    endDate,
  })
}

function revenueCard(revenue, settings, { showDate = true } = {}) {
  return `
    <article class="card revenue-card${selectedIds.has(revenue.id) ? ' is-selected' : ''}" data-id="${esc(revenue.id)}" data-selectable="${esc(revenue.id)}">
      <div class="card-body">
        <div class="card-top">
          <div class="card-name-row">
            <h4 class="card-name">${esc(revenue.note) || 'Recette'}</h4>
          </div>
          <span class="card-amount text-success">${formatMoney(revenue.amount, settings.currency)}</span>
        </div>
        ${
          showDate
            ? `<div class="card-meta"><span class="card-date">${icon('calendar', 12)} ${esc(formatDateFull(revenue.date, true))}</span></div>`
            : ''
        }
        <div class="card-actions">
          <button type="button" class="icon-btn icon-btn--plain" data-action="edit-revenue" data-id="${esc(revenue.id)}" aria-label="Modifier la recette" title="Modifier">${icon('edit', 14)}</button>
          <button type="button" class="icon-btn icon-btn--plain is-danger" data-action="delete-revenue" data-id="${esc(revenue.id)}" aria-label="Supprimer la recette" title="Supprimer">${icon('trash', 14)}</button>
        </div>
      </div>
    </article>`
}

function daysHtml(revenues, settings) {
  return groupByDate(revenues)
    .map(
      (group) => `
      <section class="group">
        <header class="group-head">
          <h3>${esc(dayLabel(group.date))}</h3>
          <span class="group-count">${group.items.length}</span>
          <span class="group-total text-success">${formatMoney(group.total, settings.currency)}</span>
        </header>
        <div class="grid grid--card">${group.items.map((revenue) => revenueCard(revenue, settings)).join('')}</div>
      </section>`
    )
    .join('')
}

function listHtml(revenues, settings) {
  return `
    <div class="revenue-list revenue-rows">
      ${revenues
        .map(
          (revenue) => `
        <article class="revenue-row${selectedIds.has(revenue.id) ? ' is-selected' : ''}" data-id="${esc(revenue.id)}" data-selectable="${esc(revenue.id)}">
          <div class="revenue-row-when">
            <strong>${esc(dayLabel(revenue.date))}</strong>
            ${revenue.note ? `<span>${esc(revenue.note)}</span>` : ''}
          </div>
          <strong class="revenue-row-amount text-success">${formatMoney(revenue.amount, settings.currency)}</strong>
          <div class="card-actions">
            <button type="button" class="icon-btn icon-btn--plain" data-action="edit-revenue" data-id="${esc(revenue.id)}" aria-label="Modifier la recette" title="Modifier">${icon('edit', 14)}</button>
            <button type="button" class="icon-btn icon-btn--plain is-danger" data-action="delete-revenue" data-id="${esc(revenue.id)}" aria-label="Supprimer la recette" title="Supprimer">${icon('trash', 14)}</button>
          </div>
        </article>`
        )
        .join('')}
    </div>`
}

function emptyState() {
  return `
    <div class="empty">
      <span class="empty-mark">${icon('trendingUp', 30)}</span>
      <div class="empty-copy">
        <strong>Aucune recette</strong>
        <p>Enregistrez vos revenus quotidiens pour suivre la performance du shop.</p>
      </div>
      <button type="button" class="btn btn--primary btn--lg" data-action="open-revenue-form">${icon('plus', 16)} Ajouter une recette</button>
    </div>`
}

function results() {
  const { revenues, settings } = expStore.getExpenses()
  /* Changer de vue ou de filtre efface la sélection : les ids ne
     correspondent plus forcément à ce qui est affiché. */
  selectedIds.clear()
  if (compareMode) return compareHtml(compareTree(revenues), settings)
  /* « Du » et « Au » filtrent la liste ; vides, ils ne retirent rien. */
  const period = revenues.filter(
    (revenue) => (!startDate || revenue.date >= startDate) && (!endDate || revenue.date <= endDate),
  )
  if (!period.length) {
    return emptyState()
  }
  const sorted = sortedRevenues(period)
  return layout === 'list' ? listHtml(sorted, settings) : daysHtml(sorted, settings)
}

/** Tableau mois → jours dépliables, une colonne par année. Cliquer un mois
    déplie ses jours ; une case vide = aucune recette. */
export function compareHtml(tree, settings) {
  const { years, months } = tree
  if (!months.length) {
    return `
      <div class="compare-empty">
        <span class="compare-empty-mark">${icon('chart', 28)}</span>
        <strong>Aucune recette à comparer</strong>
        <p>Les mois et leurs jours apparaîtront ici dès que des recettes seront enregistrées.</p>
      </div>`
  }
  const money = (value) => (value ? formatMoney(value, settings.currency) : '–')
  const sum = (byYear) => [...byYear.values()].reduce((acc, value) => acc + value, 0)
  const cell = (byYear, year) => {
    const value = byYear.get(year)
    return `<td class="compare-cell${value === undefined ? ' is-empty' : ''}">${value === undefined ? '–' : formatMoney(value, settings.currency)}</td>`
  }
  const row = (label, byYear, { toggle = '', kind = '', attrs = '' } = {}) => `
    <tr class="${kind}" ${attrs}>
      <th scope="row" class="compare-col-period">${toggle}${esc(label)}</th>
      ${years.map((year) => cell(byYear, year)).join('')}
      <td class="compare-cell is-total">${money(sum(byYear))}</td>
    </tr>`
  const grand = new Map(years.map((year) => [
    year,
    months.reduce((acc, month) => acc + (month.years.get(year) || 0), 0),
  ]))
  /* Écart dernière − première année, tous mois confondus. */
  const gap = expModel.revenueComparisonGap(
    years.map((year) => ({ unit: 'month', key: 'all', year, total: grand.get(year) })),
  )
  return `
    <div class="compare-view">
      <div class="compare-table-wrap">
        <table class="compare-table">
          <thead>
            <tr>
              <th scope="col" class="compare-col-period">Période</th>
              ${years.map((year) => `<th scope="col">${esc(year)}</th>`).join('')}
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            ${months.map((month) => {
              const open = compareExpanded.has(month.key)
              const toggle = `<span class="compare-caret">${icon(open ? 'chevronDown' : 'chevronRight', 12)}</span>`
              const attrs = `data-action="toggle-month" data-month="${esc(month.key)}" tabindex="0" aria-expanded="${open}"`
              return row(periodLabel('month', month.key), month.years, { toggle, kind: 'compare-month-row', attrs })
                + (open ? month.days.map((day) => row(periodLabel('day', day.key), day.years, { kind: 'compare-day-row' })).join('') : '')
            }).join('')}
          </tbody>
          <tfoot>
            ${row('Total', grand, { kind: 'compare-grand-row' })}
          </tfoot>
        </table>
      </div>
      <div class="compare-cards">
        ${months.map((month) => {
          const open = compareExpanded.has(month.key)
          const yearsHtml = years.map((year) => {
            const value = month.years.get(year)
            return `<span class="compare-card-year${value ? '' : ' is-empty'}"><span>${esc(year)}</span><strong>${value ? formatMoney(value, settings.currency) : '–'}</strong></span>`
          }).join('')
          const daysHtml = open ? month.days.map((day) => `
            <li class="compare-card-day">
              <span class="compare-card-day-label">${esc(periodLabel('day', day.key))}</span>
              <span class="compare-card-day-values">${years.map((year) => {
                const value = day.years.get(year)
                return `<span class="${value ? '' : 'is-empty'}">${value ? formatMoney(value, settings.currency) : '–'}</span>`
              }).join('')}</span>
            </li>`).join('') : ''
          return `
          <article class="compare-card${open ? ' is-open' : ''}">
            <button type="button" class="compare-card-head" data-action="toggle-month" data-month="${esc(month.key)}" aria-expanded="${open}">
              <span class="compare-card-title">${icon(open ? 'chevronDown' : 'chevronRight', 14)}${esc(periodLabel('month', month.key))}</span>
              <strong class="compare-card-total">${money(sum(month.years))}</strong>
            </button>
            <div class="compare-card-years">${yearsHtml}</div>
            ${open && daysHtml ? `<ul class="compare-card-days">${daysHtml}</ul>` : ''}
          </article>`
        }).join('')}
        <div class="compare-cards-total">
          <span>Total</span>
          <strong>${money(sum(grand))}</strong>
        </div>
      </div>
      ${gap ? `
      <div class="compare-gap ${gap.gap >= 0 ? 'is-up' : 'is-down'}" data-role="compare-gap">
        ${icon(gap.gap >= 0 ? 'trendingUp' : 'trendingDown', 16)}
        <span class="compare-gap-label">
          Dernière − première période${gap.pairs > 1 ? ` (${gap.pairs})` : ''}
          <span class="compare-gap-sub">${formatMoney(gap.first, settings.currency)} → ${formatMoney(gap.last, settings.currency)}</span>
        </span>
        <strong>${gap.gap >= 0 ? '+' : '−'}${formatMoney(Math.abs(gap.gap), settings.currency)}</strong>
      </div>` : ''}
    </div>`
}

/** Met à jour uniquement l'en-tête (total sélection) sans repeindre la liste. */
function refreshSelectionTotal() {
  if (!host) return
  const head = host.querySelector('.screen-stats')
  if (!head) return
  const section = host.querySelector('.view--revenues')
  if (!section) return
  /* On re-render le header entier : il est petit, pas besoin d'optimiser. */
  const newHead = document.createElement('template')
  newHead.innerHTML = header().trim()
  const oldHead = host.querySelector('.screen-head')
  if (oldHead) oldHead.replaceWith(newHead.content.firstChild)
}

/** Bascule la sélection d'une recette : ajoute si absente, retire sinon. */
function toggleSelection(id) {
  if (selectedIds.has(id)) {
    selectedIds.delete(id)
  } else {
    selectedIds.add(id)
  }
  if (!host) return
  const el = host.querySelector(`[data-selectable="${CSS.escape(id)}"]`)
  if (el) el.classList.toggle('is-selected', selectedIds.has(id))
  refreshSelectionTotal()
}

/** Efface toute la sélection et rafraîchit l'en-tête. */
function clearSelection() {
  if (!selectedIds.size) return
  selectedIds.clear()
  if (!host) return
  host.querySelectorAll('.is-selected').forEach((el) => el.classList.remove('is-selected'))
  refreshSelectionTotal()
}

/** Attache les gestes de sélection : appui long pour initier, appui court
   pour ajouter/retirer une ligne, effacer depuis le badge. */
function bindSelection() {
  if (!host) return
  const LONG_PRESS_MS = 400
  let pending = null

  const cancelPending = () => {
    if (pending) {
      clearTimeout(pending.timer)
      pending = null
    }
  }

  const findSelectable = (target) => {
    if (!target || !(target instanceof Element)) return null
    return target.closest('[data-selectable]')
  }

  const isInteractiveTarget = (target) => {
    /* On laisse les boutons d'action (modifier, supprimer) fonctionner
       normalement : l'appui long ne doit pas interférer avec eux. */
    return Boolean(target?.closest('button, a, input, textarea, [contenteditable="true"]'))
  }

  host.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    const row = findSelectable(event.target)
    if (!row || isInteractiveTarget(event.target)) return
    const id = row.getAttribute('data-selectable')
    if (!id) return
    pending = {
      id,
      row,
      fired: false,
      timer: setTimeout(() => {
        if (!pending) return
        pending.fired = true
        row.classList.add('is-pressing')
        /* Si rien n'était sélectionné, l'appui long démarre la sélection
           avec cette ligne, comme dans la galerie du téléphone. */
        if (selectedIds.size === 0) {
          toggleSelection(id)
        } else {
          toggleSelection(id)
        }
        if (navigator.vibrate) navigator.vibrate(20)
      }, LONG_PRESS_MS),
    }
  })

  host.addEventListener('pointerup', (event) => {
    if (!pending) return
    const { id, fired } = pending
    cancelPending()
    /* Si l'appui long n'a pas déclenché mais qu'on est en mode sélection,
       un appui court sur une ligne l'ajoute/retire de la sélection. */
    if (!fired && selectedIds.size > 0) {
      const row = findSelectable(event.target)
      if (row && row.getAttribute('data-selectable') === id && !isInteractiveTarget(event.target)) {
        event.preventDefault()
        toggleSelection(id)
      }
    }
  })

  host.addEventListener('pointercancel', cancelPending)
  host.addEventListener('pointerleave', cancelPending)
  host.addEventListener('contextmenu', (event) => {
    /* Sur desktop, le clic droit ne doit pas ouvrir le menu pendant
       un appui long en cours. */
    if (pending && pending.fired) event.preventDefault()
  })

  host.addEventListener('click', (event) => {
    const clearBtn = event.target.closest('[data-action="clear-selection"]')
    if (clearBtn) {
      event.preventDefault()
      clearSelection()
    }
  })
}

/** Déplie ou replie les jours d'un mois : toute la ligne est cliquable. */
function bindCompareTree() {
  if (!host) return
  const results = host.querySelector('[data-role="results"]')
  results?.querySelectorAll('[data-action="toggle-month"]').forEach((row) => {
    const toggle = () => {
      const key = row.dataset.month
      if (compareExpanded.has(key)) compareExpanded.delete(key)
      else compareExpanded.add(key)
      paint()
    }
    row.addEventListener('click', toggle)
    if (row.tagName !== 'BUTTON') {
      row.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        toggle()
      })
    }
  })
}

function paint() {
  if (!host) return
  host.innerHTML = `
    <section class="view view--revenues">
      ${header()}
      ${toolbar()}
      ${actions()}
      <div class="list-results" data-role="results">
        ${results()}
      </div>
    </section>`
  bindToolbar(host, 'set-revenues', {
    onSort: (value) => {
      sort = value
      paint()
    },
    onLayout: (value) => {
      layout = value === 'list' ? 'list' : 'days'
      paint()
    },
    onStartDateChange: (value) => {
      startDate = value || ''
      /* Une période inversée n'afficherait rien : on remet l'autre
         borne dans l'ordre plutôt que de laisser un écran vide. */
      if (startDate && endDate && endDate < startDate) endDate = startDate
      paint()
    },
    onEndDateChange: (value) => {
      endDate = value || ''
      if (startDate && endDate && endDate < startDate) startDate = endDate
      paint()
    },
    onCompareModeChange: (value) => {
      compareMode = value
      paint()
    },
  })
  bindSelection()
  bindCompareTree()
}

export const revenuesView = {
  id: 'revenues',
  route: 'recettes',
  label: 'Recettes',
  icon: 'trendingUp',
  mount(element) {
    host = element
    paint()
  },
  update() {
    paint()
  },
}