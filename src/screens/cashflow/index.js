/* ------------------------------------------------------------------ */
/* Écran Caisse — suivi des flux d'argent entre personnes                */
/*                                                                      */
/* Affiche le cash disponible (recettes + investissements - dépenses - factures) */
/* et les soldes de chaque personne. Permet les transferts et l'ajout    */
/* de nouvelles personnes.                                               */
/* ------------------------------------------------------------------ */

import { esc, formatMoney, round2, toNumber } from '../../core/utils.js'
import { icon } from '../../ui/icons.js'
import { CARD_LIST_LAYOUTS, toolbarHtml } from '../../ui/toolbar.js'
import { closeDialog, loadingBlock } from '../../ui/dialog.js'
import { toast, confirmAction } from '../../core/feedback.js'
import * as cashflowModel from '../../data/cashflow-model.js'
import * as cashflowStore from '../../data/cashflow-store.js'
import * as expStore from '../../data/expenses-store.js'
import { getBills } from '../../data/store.js'

/* ------------------------------------------------------------------ */
/* State                                                              */
/* ------------------------------------------------------------------ */

let host = null
let query = ''
let layout = 'cards'
let showTransfers = false

const LAYOUTS = [
  { value: 'cards', label: 'Cartes', icon: 'grid' },
  { value: 'list', label: 'Liste', icon: 'list' },
]

/* ------------------------------------------------------------------ */
/* Header                                                             */
/* ------------------------------------------------------------------ */

function header() {
  const { persons, transfers, settings } = cashflowStore.getCashFlow()
  
  // Calculate cash available
  const expenses = expStore.getExpenses()
  const revenues = expenses.revenues
  const bills = getBills()
  const expenseList = expenses.expenses
  
  const availableCash = cashflowModel.calculateAvailableCash(revenues, bills, expenseList, expenses.investments)
  const personsWithBalances = cashflowModel.calculatePersonBalances(persons, transfers)
  const totalPersonBalances = cashflowModel.totalPersonBalances(personsWithBalances)
  /* Ce qui reste vraiment une fois les soldes des personnes honorés. */
  const remaining = Math.round((availableCash - totalPersonBalances) * 100) / 100
  const remainingClass = remaining >= 0 ? 'text-success' : 'text-danger'
  const totalBalancesClass = totalPersonBalances >= 0 ? 'text-success' : 'text-danger'
  const cashLibreClass = availableCash >= 0 ? 'text-success' : 'text-danger'

  return `
    <header class="screen-head">
      <div class="screen-head-main">
        <span class="screen-eyebrow">Caisse &amp; Flux</span>
        <h1 class="screen-title">Caisse</h1>
        <p class="screen-sub">
          <span class="screen-total ${remainingClass}">
            ${formatMoney(remaining, settings.currency)} reste disponible
          </span>
          · ${formatMoney(availableCash, settings.currency)} de cash libre
          · ${formatMoney(totalPersonBalances, settings.currency)} avec les personnes
        </p>
      </div>
      <div class="screen-stats">
        <div class="stat ${cashLibreClass}">
          <span class="stat-label ${cashLibreClass}">Cash libre</span>
          <span class="stat-value ${cashLibreClass}">${formatMoney(availableCash, settings.currency)}</span>
        </div>
        <div class="stat">
          <span class="stat-label ${totalBalancesClass}">Soldes personnes</span>
          <span class="stat-value ${totalBalancesClass}">${formatMoney(totalPersonBalances, settings.currency)}</span>
        </div>
        <div class="stat">
          <span class="stat-label ${remainingClass}">Reste disponible</span>
          <span class="stat-value ${remainingClass}">${formatMoney(remaining, settings.currency)}</span>
        </div>
      </div>
    </header>`
}

/* ------------------------------------------------------------------ */
/* Toolbar                                                            */
/* ------------------------------------------------------------------ */

function toolbar() {
  return toolbarHtml({
    id: 'cashflow-sort',
    prefix: 'set-cashflow',
    sort: 'recent',
    sortOptions: [],
    layout,
    layouts: LAYOUTS,
  })
}

/* ------------------------------------------------------------------ */
/* Actions                                                            */
/* ------------------------------------------------------------------ */

function actions() {
  return `
    <div class="section-actions">
      <button type="button" class="btn btn--primary btn--sm" data-action="open-person-form">${icon('user', 14)} Ajouter une personne</button>
      <button type="button" class="btn btn--ghost btn--sm" data-action="toggle-transfers"
              aria-pressed="${showTransfers ? 'true' : 'false'}">
        ${icon('send', 14)} ${showTransfers ? "Masquer l'historique" : 'Historique'}
      </button>
    </div>`
}

/* ------------------------------------------------------------------ */
/* Persons List                                                       */
/* ------------------------------------------------------------------ */

function renderPersonCard(person, balances, settings) {
  const balance = balances.find(b => b.id === person.id)?.currentBalance || person.balance || 0
  const balanceClass = balance > 0 ? 'text-success' : balance < 0 ? 'text-danger' : 'text-muted'
  
  return `
    <article class="card person-card" data-id="${esc(person.id)}">
      <div class="card-body" data-role="card-body">
        <div class="card-top">
          <h4 class="card-name">${esc(person.name)}</h4>
          <span class="card-amount ${balanceClass}">${formatMoney(balance, settings.currency)}</span>
        </div>
        ${person.note ? `<p class="card-note">${icon('messageSquare', 12)} ${esc(person.note)}</p>` : ''}
        <div class="card-actions">
          <button type="button" class="btn btn--secondary btn--sm" data-action="open-transfer-form" data-person-id="${esc(person.id)}">${icon('send', 13)} Transférer</button>
          <button type="button" class="icon-btn icon-btn--plain" data-action="credit-person" data-id="${esc(person.id)}" aria-label="Ajuster le solde (ajouter / retirer)" title="Ajuster le solde (ajouter / retirer)">${icon('plus', 14)}</button>
          <button type="button" class="icon-btn icon-btn--plain" data-action="edit-person-balance" data-id="${esc(person.id)}" aria-label="Modifier le solde" title="Modifier le solde">${icon('edit', 13)}</button>
          <button type="button" class="icon-btn icon-btn--plain" data-action="reset-person-balance" data-id="${esc(person.id)}" aria-label="Remettre le solde à zéro" title="Remettre le solde à zéro">${icon('undo', 14)}</button>
        </div>
      </div>
    </article>`
}

function renderPersonList(persons, balances, settings) {
  if (!persons.length && !showTransfers) {
    return emptyState()
  }
  
  const gridClass = layout === 'list' ? 'grid grid--list' : 'grid grid--card'
  
  return `
    ${persons.length
      ? `<section class="group">
          <div class="${gridClass}">${persons
            .map(p => renderPersonCard(p, balances, settings))
            .join('')}</div>
        </section>`
      : ''
    }
    ${showTransfers ? renderTransfersSection(balances, settings) : ''}
  `
}

/* ------------------------------------------------------------------ */
/* Transfers Section                                                  */
/* ------------------------------------------------------------------ */

function renderTransfersSection(balances, settings) {
  const { transfers } = cashflowStore.getCashFlow()
  
  if (!transfers.length) {
    return `
      <section class="group">
        <h2 class="group-title">Transferts</h2>
        <div class="empty">
          <span class="empty-mark">${icon('send', 30)}</span>
          <p class="empty-copy">Aucun transfert enregistré.</p>
        </div>
      </section>
    `
  }
  
  const sorted = [...transfers].sort((a, b) => new Date(b.date) - new Date(a.date))
  
  return `
    <section class="group">
      <h2 class="group-title">Transferts</h2>
      ${sorted.map(t => renderTransferItem(t, balances, settings)).join('')}
    </section>
  `
}

function renderTransferItem(transfer, balances, settings) {
  const from = balances.find(b => b.id === transfer.from)
  const to = balances.find(b => b.id === transfer.to)
  
  return `
    <article class="card transfer-card" data-id="${esc(transfer.id)}">
      <div class="card-body">
        <div class="card-top">
          <span class="badge badge--accent">${formatMoney(transfer.amount, settings.currency)}</span>
          <span class="transfer-dater">${esc(transfer.date)}</span>
        </div>
        <div class="transfer-between">
          <span class="transfer-from">${esc(from?.name || transfer.from)}</span>
          ${icon('send', 12)}
          <span class="transfer-to">${esc(to?.name || transfer.to)}</span>
        </div>
        ${transfer.note ? `<p class="card-note">${icon('messageSquare', 12)} ${esc(transfer.note)}</p>` : ''}
        <div class="card-actions">
          <button type="button" class="icon-btn icon-btn--plain" data-action="edit-transfer" data-id="${esc(transfer.id)}" aria-label="Modifier" title="Modifier">${icon('edit', 14)}</button>
          <button type="button" class="icon-btn icon-btn--plain is-danger" data-action="delete-transfer" data-id="${esc(transfer.id)}" aria-label="Supprimer" title="Supprimer">${icon('trash', 14)}</button>
        </div>
      </div>
    </article>
  `
}

/* ------------------------------------------------------------------ */
/* Empty State                                                        */
/* ------------------------------------------------------------------ */

function emptyState() {
  return `
    <div class="empty">
      <span class="empty-mark">${icon('wallet', 30)}</span>
      <div class="empty-copy">
        <strong>Aucune personne</strong>
        <p>Ajoutez des personnes pour suivre les transferts d'argent entre collaborateurs.</p>
      </div>
      <button type="button" class="btn btn--primary btn--lg" data-action="open-person-form">${icon('user', 16)} Ajouter une personne</button>
    </div>
  `
}

/* ------------------------------------------------------------------ */
/* Results                                                            */
/* ------------------------------------------------------------------ */

function results() {
  const { persons, transfers, settings } = cashflowStore.getCashFlow()
  const balances = cashflowModel.calculatePersonBalances(persons, transfers)
  
  // Always show persons, and show transfers section when requested
  return renderPersonList(persons, balances, settings)
}

/* ------------------------------------------------------------------ */
/* Dialog - Person Form                                               */
/* ------------------------------------------------------------------ */

export function openPersonForm(person = null) {
  const { settings } = cashflowStore.getCashFlow()
  const isEdit = Boolean(person)
  const title = isEdit ? 'Modifier la personne' : 'Nouvelle personne'
  
  const initialName = person?.name || ''
  const initialBalance = person?.balance !== undefined ? person.balance : ''
  const initialNote = person?.note || ''
  
  const dialog = document.createElement('dialog')
  dialog.className = 'dialog dialog--form'
  dialog.innerHTML = `
    <form method="dialog" id="person-form">
      <div class="dialog-sheet-head">
        <div class="dialog-sheet-icon">${icon('user', 20)}</div>
        <div class="dialog-sheet-text">
          <h2>${esc(title)}</h2>
          <p class="dialog-sheet-sub">${isEdit ? 'Mettre à jour la fiche et le solde' : 'Collaborateur, partenaire ou proche'}</p>
        </div>
        <button type="button" class="icon-btn icon-btn--plain" data-close aria-label="Fermer">${icon('x', 14)}</button>
      </div>

      <div class="dialog-body dialog-sheet-body">
        <div class="field">
          <label for="person-name">Nom</label>
          <input id="person-name" type="text" required placeholder="Ex: Moh, Salim, Hakima" 
                 value="${esc(initialName)}">
        </div>
        
        <div class="field">
          <label for="person-balance">Solde initial</label>
          <div class="transfer-amount-field">
            <input id="person-balance" type="number" inputmode="decimal" 
                   placeholder="0" value="${esc(initialBalance)}">
            <span class="transfer-currency">${esc(settings.currency)}</span>
          </div>
          <p class="field-hint">Solde en ${settings.currency}. Positive = argent reçu, négative = argent envoyé.</p>
        </div>
        
        <div class="field">
          <label for="person-note">Note (facultatif)</label>
          <textarea id="person-note" rows="2" placeholder="Collaborateur, partenaire, etc...">${esc(initialNote)}</textarea>
        </div>
      </div>
      
      <div class="dialog-foot dialog-sheet-foot">
        ${isEdit ? `<button type="button" class="btn btn--danger btn--sm" data-person-delete>${icon('trash', 13)} Supprimer</button>` : ''}
        <button type="button" class="btn btn--ghost" data-close>${icon('x', 13)} Annuler</button>
        <button type="submit" class="btn btn--primary">${icon('save', 13)} ${isEdit ? 'Enregistrer' : 'Ajouter'}</button>
      </div>
    </form>
  `
  
  dialog.addEventListener('close', () => dialog.remove())
  /* Le clic sur le voile (hors de la feuille) ferme aussi le dialogue. */
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog(dialog)
  })

  const form = dialog.querySelector('#person-form')
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    
    const name = form.querySelector('#person-name').value.trim()
    const balance = toNumber(form.querySelector('#person-balance').value) || 0
    const note = form.querySelector('#person-note').value.trim()
    
    if (!name) {
      toast('Le nom est obligatoire.', { type: 'error' })
      return
    }
    
    try {
      if (isEdit) {
        cashflowStore.updatePerson(person.id, { name, balance, note })
        toast('Personne modifiée.', { type: 'ok' })
      } else {
        cashflowStore.addPerson({ name, balance, note })
        toast('Personne ajoutée.', { type: 'ok' })
      }
      closeDialog(dialog)
    } catch (error) {
      toast(error.message || 'Erreur lors de l\'enregistrement.', { type: 'error' })
    }
  })
  
  form.querySelector('[data-person-delete]')?.addEventListener('click', async () => {
    const confirmed = await confirmAction({
      title: 'Supprimer cette personne ?',
      message: 'Cette action supprimera aussi tous les transferts associés.',
      confirmLabel: 'Supprimer',
      danger: true,
    })
    if (!confirmed) return
    cashflowStore.deletePerson(person.id)
    toast('Personne supprimée.', { type: 'info' })
    closeDialog(dialog)
  })

  form.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => closeDialog(dialog)))
  document.body.appendChild(dialog)
  dialog.showModal()
  form.querySelector('#person-name')?.focus()
}

/* ------------------------------------------------------------------ */
/* Dialog - Transfer Form                                             */
/* ------------------------------------------------------------------ */

export function openTransferForm(transfer = null, { fromId = '' } = {}) {
  const { persons, transfers, settings } = cashflowStore.getCashFlow()
  const isEdit = Boolean(transfer)
  const title = isEdit ? 'Modifier le transfert' : 'Nouveau transfert'

  /* Les soldes sont déjà tenus à jour par le store : on ne rejoue pas les
     transferts ici (voir cashflow-model). */
  const balances = cashflowModel.calculatePersonBalances(persons, transfers)
  const balanceOf = (id) => balances.find(b => b.id === id)?.currentBalance || 0

  const personOptions = persons
    .map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${formatMoney(balanceOf(p.id), settings.currency)})</option>`)
    .join('')

  /* Suggestion : le dernier destinataire utilisé par cet expéditeur. L'où
     vient de l'historique déjà synchronisé — aucun état à persister. À défaut,
     la personne la plus découvert, puis la première de la liste. */
  const suggestTo = (from) => {
    const others = persons.filter(p => p.id !== from)
    const last = [...transfers]
      .filter(t => t.from === from && others.some(p => p.id === t.to))
      .sort((a, b) => `${b.createdAt || ''}${b.date || ''}`.localeCompare(`${a.createdAt || ''}${a.date || ''}`))[0]
    if (last) return last.to
    return [...others].sort((a, b) => balanceOf(a.id) - balanceOf(b.id))[0]?.id || ''
  }

  const toOptions = (selected, from) => persons
    .filter(p => p.id !== from)
    .map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)} (${formatMoney(balanceOf(p.id), settings.currency)})</option>`)
    .join('')

  const initialFrom = transfer?.from || fromId || persons[0]?.id || ''
  const initialTo = transfer?.to || (initialFrom ? suggestTo(initialFrom) : '')
  const initialAmount = transfer?.amount !== undefined ? transfer.amount : ''
  const initialDate = transfer?.date || new Date().toISOString().slice(0, 10)
  const initialNote = transfer?.note || ''
  /* En modification, l'ancien montant est déjà dans le solde : « Tout » doit
     pouvoir le remettre en jeu sans proposer moins que le disponible réel. */
  const availableFor = (id) => round2(balanceOf(id) + (isEdit && transfer.from === id ? transfer.amount || 0 : 0))

  const dialog = document.createElement('dialog')
  dialog.className = 'dialog dialog--transfer'
  dialog.innerHTML = `
    <form method="dialog" id="transfer-form">
      <div class="dialog-sheet-head">
        <div class="dialog-sheet-icon">${icon('send', 20)}</div>
        <div class="dialog-sheet-text">
          <h2>${esc(title)}</h2>
          <p class="dialog-sheet-sub">Transfert d'argent entre collaborateurs</p>
        </div>
        <button type="button" class="icon-btn icon-btn--plain" data-close aria-label="Fermer">${icon('x', 14)}</button>
      </div>
      <div class="dialog-body dialog-sheet-body">
        <div class="transfer-route">
          <div class="field transfer-field">
            <label for="transfer-from">De</label>
            <select id="transfer-from" required>
              <option value="">Sélectionner l'expéditeur</option>
              ${personOptions}
            </select>
          </div>
          <div class="transfer-arrow">${icon('chevronRight', 18)}</div>
          <div class="field transfer-field">
            <label for="transfer-to">Vers</label>
            <select id="transfer-to" required>${toOptions(initialTo, initialFrom)}</select>
          </div>
        </div>
        <div class="field">
          <label for="transfer-amount">Montant</label>
          <div class="transfer-amount-wrap">
            <div class="transfer-amount-field">
              <input id="transfer-amount" type="number" inputmode="decimal" min="0" required
                     placeholder="0" value="${esc(initialAmount)}">
              <span class="transfer-currency">${esc(settings.currency)}</span>
            </div>
            <button type="button" class="transfer-full-btn" data-full-amount
                    title="Envoyer tout le solde disponible">Tout</button>
          </div>
          <p class="field-hint" data-available>Disponible : ${formatMoney(availableFor(initialFrom), settings.currency)}</p>
        </div>
        <div class="field">
          <label for="transfer-date">Date</label>
          <input id="transfer-date" type="date" required value="${esc(initialDate)}">
        </div>
        <div class="field">
          <label for="transfer-note">Note (facultatif)</label>
          <textarea id="transfer-note" rows="2" placeholder="Motif du transfert...">${esc(initialNote)}</textarea>
        </div>
      </div>
      <div class="dialog-foot dialog-sheet-foot">
        <button type="button" class="btn btn--ghost" data-close>${icon('x', 13)} Annuler</button>
        ${isEdit ? `<button type="button" class="btn btn--danger btn--sm" data-action="delete-transfer" data-id="${esc(transfer.id)}">${icon('trash', 13)} Supprimer</button>` : ''}
        <button type="submit" class="btn btn--primary">${icon('save', 13)} ${isEdit ? 'Enregistrer' : 'Envoyer'}</button>
      </div>
    </form>
  `
  dialog.addEventListener('close', () => dialog.remove())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog(dialog)
  })

  const form = dialog.querySelector('#transfer-form')
  const fromSelect = form.querySelector('#transfer-from')
  const toSelect = form.querySelector('#transfer-to')
  const amountInput = form.querySelector('#transfer-amount')
  const availableHint = form.querySelector('[data-available]')
  fromSelect.value = initialFrom

  /* L'expéditeur change : on reconstruit la liste des destinataires sans lui,
     en gardant le choix courant s'il reste valide. */
  fromSelect.addEventListener('change', () => {
    const from = fromSelect.value
    const previous = toSelect.value
    const keep = persons.some(p => p.id === previous && p.id !== from) ? previous : ''
    toSelect.innerHTML = toOptions(keep, from)
    toSelect.value = keep
    availableHint.textContent = `Disponible : ${formatMoney(availableFor(from), settings.currency)}`
  })

  form.querySelector('[data-full-amount]')?.addEventListener('click', () => {
    amountInput.value = String(availableFor(fromSelect.value))
  })
  
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    
    const from = form.querySelector('#transfer-from').value
    const to = form.querySelector('#transfer-to').value
    const amount = toNumber(form.querySelector('#transfer-amount').value)
    const date = form.querySelector('#transfer-date').value
    const note = form.querySelector('#transfer-note').value.trim()
    
    if (!from || !to || !amount || amount <= 0) {
      toast('Veuillez remplir tous les champs obligatoires.', { type: 'error' })
      return
    }
    
    if (from === to) {
      toast('L\'expéditeur et le destinataire ne peuvent pas être identiques.', { type: 'error' })
      return
    }
    
    // Validate sender has enough balance
    const fromPerson = persons.find(p => p.id === from)
    const fromBalance = balances.find(b => b.id === from)?.currentBalance || fromPerson?.balance || 0
    
    try {
      if (isEdit) {
        cashflowStore.updateTransfer(transfer.id, { from, to, amount, date, note })
        toast('Transfert modifié.', { type: 'ok' })
      } else {
        cashflowStore.addTransfer({ from, to, amount, date, note })
      }
      closeDialog(dialog)
    } catch (error) {
      toast(error.message || 'Erreur lors de l\'enregistrement.', { type: 'error' })
    }
  })
  
  form.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => closeDialog(dialog)))
  
  form.querySelector('[data-action="delete-transfer"]')?.addEventListener('click', async () => {
    const confirmed = await confirmAction({
      title: 'Supprimer ce transfert ?',
      message: 'Cette action est irréversible.',
      confirmLabel: 'Supprimer',
      danger: true,
    })
    if (confirmed) {
      cashflowStore.deleteTransfer(transfer.id)
      toast('Transfert supprimé.', { type: 'info' })
      closeDialog(dialog)
    }
  })
  
  document.body.appendChild(dialog)
  dialog.showModal()
  /* Expéditeur déjà choisi depuis une carte : on va droit au montant. */
  const focusTarget = initialFrom ? amountInput : fromSelect
  focusTarget?.focus()
}

/* ------------------------------------------------------------------ */
/* Dialog - Montant reçu (crédit du solde d'une personne)              */
/* ------------------------------------------------------------------ */

export function openCreditForm(id) {
  const { persons, transfers, settings } = cashflowStore.getCashFlow()
  const person = persons.find(p => p.id === id)
  if (!person) return
  const balance = cashflowModel.calculatePersonBalances(persons, transfers).find(b => b.id === id)?.currentBalance || 0

  const dialog = document.createElement('dialog')
  dialog.className = 'dialog dialog--credit'
  dialog.innerHTML = `
    <form method="dialog" id="credit-form">
      <div class="dialog-sheet-head">
        <div class="dialog-sheet-icon">${icon('edit', 20)}</div>
        <div class="dialog-sheet-text">
          <h2>Ajuster le solde</h2>
          <p class="dialog-sheet-sub">Pour ${esc(person.name)} — solde ${formatMoney(balance, settings.currency)}</p>
        </div>
        <button type="button" class="icon-btn icon-btn--plain" data-close aria-label="Fermer">${icon('x', 14)}</button>
      </div>

      <div class="dialog-body dialog-sheet-body">
        <div class="field">
          <label for="credit-mode">Action</label>
          <select id="credit-mode" class="select">
            <option value="add" selected>Ajouter (+)</option>
            <option value="sub">Retirer (-)</option>
          </select>
        </div>
        <div class="field">
          <label for="credit-amount">Montant</label>
          <div class="transfer-amount-field">
            <input id="credit-amount" type="number" inputmode="decimal" min="0" step="any" required placeholder="0">
            <span class="transfer-currency">${esc(settings.currency)}</span>
          </div>
        </div>
      </div>

      <div class="dialog-foot dialog-sheet-foot">
        <button type="button" class="btn btn--ghost" data-close>${icon('x', 13)} Annuler</button>
        <button type="submit" class="btn btn--primary">${icon('check', 13)} Appliquer</button>
      </div>
    </form>
  `

  dialog.addEventListener('close', () => dialog.remove())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog(dialog)
  })

  const form = dialog.querySelector('#credit-form')
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const amount = toNumber(form.querySelector('#credit-amount').value)
    if (!(amount > 0)) {
      toast('Le montant doit être supérieur à zéro.', { type: 'error' })
      return
    }
    const mode = form.querySelector('#credit-mode').value
    const current = cashflowStore.getCashFlow().persons.find(p => p.id === id)
    if (!current) return
    const next = round2((current.balance || 0) + (mode === 'sub' ? -amount : amount))
    cashflowStore.updatePerson(id, { balance: next })
    toast(mode === 'sub'
      ? `${amount} ${settings.currency} retirés de ${person.name}.`
      : `${amount} ${settings.currency} ajoutés à ${person.name}.`, { type: 'ok' })
    closeDialog(dialog)
  })
  form.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => closeDialog(dialog)))

  document.body.appendChild(dialog)
  dialog.showModal()
  form.querySelector('#credit-amount')?.focus()
}

/* ------------------------------------------------------------------ */
/* Main Paint Function                                                */
/* ------------------------------------------------------------------ */

function paint() {
  if (!host) return
  
  const { persons, transfers, settings } = cashflowStore.getCashFlow()
  
  host.innerHTML = `
    <section class="view view--cashflow">
      ${header()}
      ${actions()}
      ${toolbar()}
      <div class="list-results" data-role="results">${results()}</div>
    </section>`
  
  bindActions()
}

/* ------------------------------------------------------------------ */
/* Event Binding                                                      */
/* ------------------------------------------------------------------ */

function bindActions() {
  if (!host) return
  
  /* `open-person-form` et `open-transfer-form` sont déjà gérés par la table
     globale ACTIONS : les rebrancher ici ouvrirait deux dialogues par clic. */

  host.querySelectorAll('[data-action="toggle-transfers"]').forEach(btn => {
    btn.addEventListener('click', () => {
      showTransfers = !showTransfers
      paint()
    })
  })

  host.querySelectorAll('[data-action="edit-person-balance"]').forEach(btn => {
    btn.addEventListener('click', (event) => {
      const id = btn.dataset.id
      const person = cashflowStore.getCashFlow().persons.find(p => p.id === id)
      openPersonForm(person)
    })
  })
  
  host.querySelectorAll('[data-action="reset-person-balance"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const person = cashflowStore.getCashFlow().persons.find(p => p.id === btn.dataset.id)
      if (!person) return
      const confirmed = await confirmAction({
        title: 'Remettre le solde à zéro ?',
        message: `Le solde de ${person.name} passera à 0. Les transferts restent dans l'historique.`,
        confirmLabel: 'Remettre à 0',
        danger: true,
      })
      if (!confirmed) return
      cashflowStore.updatePerson(person.id, { balance: 0 })
      toast(`Solde de ${person.name} remis à zéro.`, { type: 'info' })
    })
  })
  
  // Card click handler - open edit form when clicking on person card body
  host.querySelectorAll('.person-card .card-body').forEach(cardBody => {
    cardBody.addEventListener('click', (event) => {
      // Don't open form if clicking on action buttons
      if (event.target.closest('[data-action]')) return
      const article = cardBody.closest('[data-id]')
      if (article) {
        const id = article.dataset.id
        const person = cashflowStore.getCashFlow().persons.find(p => p.id === id)
        if (person) openPersonForm(person)
      }
    })
  })
  
  host.querySelectorAll('[data-action="edit-transfer"]').forEach(btn => {
    btn.addEventListener('click', (event) => {
      const id = btn.dataset.id
      const transfer = cashflowStore.getCashFlow().transfers.find(t => t.id === id)
      if (transfer) openTransferForm(transfer)
    })
  })
  
  host.querySelectorAll('[data-action="delete-transfer"]').forEach(btn => {
    btn.addEventListener('click', async (event) => {
      const id = btn.dataset.id
      const confirmed = await confirmAction({
        title: 'Supprimer ce transfert ?',
        message: 'Cette action est irréversible.',
        confirmLabel: 'Supprimer',
        danger: true,
      })
      if (confirmed) {
        cashflowStore.deleteTransfer(id)
        toast('Transfert supprimé.', { type: 'info' })
      }
    })
  })
  
  // Layout selector (the toolbar emits `set-cashflow-layout` + `data-value`)
  host.querySelectorAll('[data-action="set-cashflow-layout"]').forEach(btn => {
    btn.addEventListener('click', () => {
      layout = btn.dataset.value
      paint()
    })
  })
}

/* ------------------------------------------------------------------ */
/* Export View                                                        */
/* ------------------------------------------------------------------ */

export const cashflowView = {
  id: 'cashflow',
  route: 'caisse',
  label: 'Caisse',
  icon: 'wallet',
  mount(element) {
    host = element
    query = ''
    layout = 'cards'
    showTransfers = false
    
    // Seed default persons if empty
    const { persons } = cashflowStore.getCashFlow()
    if (persons.length === 0) {
      cashflowStore.seedDefaultPersons()
    }
    
    paint()
  },
  update() {
    paint()
  },
}