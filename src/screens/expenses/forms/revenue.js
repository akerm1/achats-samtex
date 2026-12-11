/* ------------------------------------------------------------------ */
/* Formulaire Recette (une entrée datée)                               */
/*                                                                     */
/* Une recette peut être répartie sur la caisse des personnes : le      */
/* formulaire propose qui détient l'argent, puis complète tout seul    */
/* le reste quand une part ne couvre pas le total.                     */
/* ------------------------------------------------------------------ */

import { esc, formatMoney, round2, toNumber } from '../../../core/utils.js'
import { icon } from '../../../ui/icons.js'
import { confirmAction, toast } from '../../../core/feedback.js'
import { closeDialog } from '../../../ui/dialog.js'
import * as expStore from '../../../data/expenses-store.js'
import * as cashflowStore from '../../../data/cashflow-store.js'
import { inputField, textareaField } from './fields.js'

const shareTotal = (splits) => round2(splits.reduce((sum, part) => sum + (part.amount || 0), 0))

export function openRevenueForm(revenue = null) {
  const { settings, revenues } = expStore.getExpenses()
  const persons = cashflowStore.getCashFlow().persons
  const isEdit = Boolean(revenue)
  const title = isEdit ? 'Modifier la recette' : 'Nouvelle recette'

  const initialDate = revenue?.date || new Date().toISOString().slice(0, 10)
  const initialAmount = revenue?.amount !== undefined ? revenue.amount : ''
  const initialNote = revenue?.note || ''

  /* Répartition existante en modification ; en création, elle se propose
     dès que le montant est saisi. */
  let splits = (revenue?.cashSplits || [])
    .filter((part) => persons.some((person) => person.id === part.personId))
    .map((part) => ({ personId: part.personId, amount: part.amount }))
  let touched = isEdit

  const dialog = document.createElement('dialog')
  dialog.className = 'dialog dialog--form'
  dialog.innerHTML = `
    <form method="dialog" id="revenue-form">
      <div class="dialog-body u-stack">
        <h2>${icon(isEdit ? 'edit' : 'plus', 18)} ${esc(title)}</h2>

        ${inputField('Date', 'date', 'date', initialDate, { required: true })}

        ${inputField('Montant', 'amount', 'text', initialAmount, {
          required: true,
          placeholder: '0,00',
          inputmode: 'decimal',
          hint: `En ${settings.currency}`,
        })}

        ${persons.length ? `
        <fieldset class="split-box">
          <legend>Caisse — où est cet argent ?</legend>
          <p class="field-hint">Chaque part est ajoutée au solde de la personne.</p>
          <div class="split-rows" data-split-rows></div>
          <button type="button" class="btn btn--ghost btn--sm split-add" data-split-add>
            ${icon('plus', 12)} Ajouter une personne
          </button>
          <p class="split-summary" data-split-summary aria-live="polite"></p>
        </fieldset>` : ''}

        ${textareaField('Note (facultatif)', 'note', initialNote, { placeholder: 'Client, type de vente, référence…' })}
      </div>

      <div class="dialog-foot">
        <button type="button" class="btn btn--ghost" data-close>${icon('x', 13)} Annuler</button>
        ${isEdit ? `<button type="button" class="btn btn--danger btn--sm" data-action="delete-revenue-form" data-id="${esc(revenue.id)}">${icon('trash', 13)} Supprimer</button>` : ''}
        <button type="submit" class="btn btn--primary">${icon('save', 13)} ${isEdit ? 'Enregistrer' : 'Ajouter'}</button>
      </div>
    </form>`
  dialog.addEventListener('close', () => dialog.remove())

  const form = dialog.querySelector('#revenue-form')
  const amountInput = form.querySelector('[name="amount"]')
  const rowsHost = form.querySelector('[data-split-rows]')
  const summaryEl = form.querySelector('[data-split-summary]')

  const usedByOther = (index, personId) =>
    splits.some((part, i) => i !== index && part.personId === personId)

  /* Le dernier destinataire d'une recette répartie, puis la plus grosse
     caisse : c'est là que l'argent a le plus de chances d'être. */
  const suggestPerson = () => {
    const used = new Set(splits.map((part) => part.personId))
    const order = []
    const previous = revenues
      .filter((item) => item.id !== revenue?.id && (item.cashSplits || []).length)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)))
    for (const item of previous) {
      for (const part of item.cashSplits) order.push(part.personId)
    }
    ;[...persons]
      .sort((a, b) => (b.balance || 0) - (a.balance || 0))
      .forEach((person) => order.push(person.id))
    return order.find((id) => persons.some((p) => p.id === id) && !used.has(id)) || ''
  }

  const renderSummary = () => {
    if (!summaryEl) return
    const total = toNumber(amountInput.value) || 0
    const shared = shareTotal(splits)
    const rest = round2(total - shared)
    summaryEl.classList.toggle('is-ok', rest === 0 && shared > 0)
    summaryEl.classList.toggle('is-over', rest < 0)
    if (!splits.length) {
      summaryEl.textContent = total > 0 ? 'Aucune personne choisie : la recette ne touchera pas la caisse.' : ''
      return
    }
    summaryEl.textContent = rest === 0
      ? `Réparti : ${formatMoney(shared, settings.currency)} — complet`
      : rest > 0
        ? `Réparti : ${formatMoney(shared, settings.currency)} sur ${formatMoney(total, settings.currency)} — reste ${formatMoney(rest, settings.currency)}`
        : `Dépassement de ${formatMoney(-rest, settings.currency)} sur le montant de la recette`
  }

  const renderSplits = () => {
    if (!rowsHost) return
    rowsHost.innerHTML = splits
      .map(
        (part, index) => `
        <div class="split-row" data-index="${index}">
          <select class="select split-who" aria-label="Personne">
            ${persons
              .map(
                (person) =>
                  `<option value="${esc(person.id)}" ${person.id === part.personId ? 'selected' : ''} ${usedByOther(index, person.id) ? 'disabled' : ''}>${esc(person.name)}</option>`,
              )
              .join('')}
          </select>
          <div class="split-amount">
            <input class="input" type="text" inputmode="decimal" value="${part.amount ? esc(round2(part.amount)) : ''}" aria-label="Montant de la part">
            <span>${esc(settings.currency)}</span>
          </div>
          <button type="button" class="icon-btn icon-btn--plain is-danger" data-split-remove="${index}" aria-label="Retirer cette personne">${icon('x', 13)}</button>
        </div>`,
      )
      .join('')
    renderSummary()
  }

  /* Complète la répartition avec une autre personne tant qu'il reste de
     l'argent : 700 sur 1 000 propose 300 à quelqu'un d'autre. */
  const fillRemainder = () => {
    const total = toNumber(amountInput.value) || 0
    const rest = round2(total - shareTotal(splits))
    if (rest <= 0 || splits.length >= persons.length) return
    const personId = suggestPerson()
    if (!personId) return
    splits.push({ personId, amount: rest })
  }

  if (persons.length) {
    renderSplits()

    amountInput.addEventListener('input', () => {
      const total = toNumber(amountInput.value) || 0
      if (!touched && total > 0) {
        const personId = splits[0]?.personId || suggestPerson()
        splits = personId ? [{ personId, amount: total }] : []
        renderSplits()
        return
      }
      renderSummary()
    })

    rowsHost.addEventListener('input', (event) => {
      if (!event.target.closest('.split-amount input')) return
      renderSummary()
    })

    rowsHost.addEventListener('change', (event) => {
      const row = event.target.closest('[data-index]')
      if (!row) return
      const index = Number(row.dataset.index)

      if (event.target.classList.contains('split-who')) {
        splits[index].personId = event.target.value
        touched = true
        renderSplits()
        return
      }

      if (event.target.closest('.split-amount')) {
        splits[index].amount = round2(toNumber(event.target.value) || 0)
        touched = true
        fillRemainder()
        renderSplits()
      }
    })

    rowsHost.addEventListener('click', (event) => {
      const button = event.target.closest('[data-split-remove]')
      if (!button) return
      splits.splice(Number(button.dataset.splitRemove), 1)
      touched = true
      renderSplits()
    })

    form.querySelector('[data-split-add]')?.addEventListener('click', () => {
      if (splits.length >= persons.length) {
        toast('Toutes les personnes sont déjà réparties.', { type: 'info' })
        return
      }
      touched = true
      const total = toNumber(amountInput.value) || 0
      splits.push({ personId: suggestPerson(), amount: Math.max(round2(total - shareTotal(splits)), 0) })
      renderSplits()
    })
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const data = new FormData(form)
    const date = data.get('date')
    const amount = toNumber(data.get('amount'))
    const note = data.get('note') || ''

    if (!date) return toast('Choisissez une date.', { type: 'error' })
    if (amount === null) return toast('Montant invalide.', { type: 'error' })

    const cashSplits = splits
      .filter((part) => part.personId && part.amount > 0)
      .map((part) => ({ personId: part.personId, amount: round2(part.amount) }))

    if (shareTotal(cashSplits) > round2(amount) + 0.005) {
      return toast('La répartition dépasse le montant de la recette.', { type: 'error' })
    }

    const payload = { date, amount, note, cashSplits }

    try {
      if (isEdit) {
        expStore.updateRevenue(revenue.id, payload)
        toast('Recette modifiée.', { type: 'ok' })
      } else {
        expStore.addRevenue(payload)
        toast('Recette ajoutée.', { type: 'ok' })
      }
      closeDialog(dialog)
    } catch (error) {
      toast(error.message || 'Erreur.', { type: 'error' })
    }
  })

  form.querySelector('[data-action="delete-revenue-form"]')?.addEventListener('click', async () => {
    const confirmed = await confirmAction({
      title: 'Supprimer cette recette ?',
      message: 'Cette action est irréversible.',
      confirmLabel: 'Supprimer',
      danger: true,
    })
    if (!confirmed) return
    expStore.deleteRevenue(revenue.id)
    toast('Recette supprimée.', { type: 'info' })
    closeDialog(dialog)
  })

  form.querySelector('[data-close]')?.addEventListener('click', () => closeDialog(dialog))
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog(dialog)
  })
  document.body.appendChild(dialog)
  dialog.showModal()
  form.querySelector('input[name="date"]')?.focus()
}
