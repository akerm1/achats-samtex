/* ------------------------------------------------------------------ */
/* Client « lien privé » — un Cloudflare Worker personnel au lieu de     */
/* GitHub.                                                              */
/*                                                                      */
/* Aucun jeton, aucune expiration, aucun droit à cocher : une seule     */
/* chose à coller, l'adresse du Worker, qui contient la clé secrète.    */
/*                                                                      */
/* Le document échangé est volontairement identique à `products.json`   */
/* (`{version, updatedAt, settings, products}`), plus `bills` : la      */
/* migration depuis GitHub se fait alors par simple relecture, et les   */
/* factures — photo du ticket comprise — voyagent avec la liste.        */
/*                                                                      */
/* En plus du numéro de révision, on renvoie `rev` en nombre : c'est   */
/* ce qui permet à l'application d'ignorer une lecture plus ancienne    */
/* que ce qu'elle a déjà publié (KV est cohérent à terme).             */
/* ------------------------------------------------------------------ */

import { mergeBills, mergeExpenses } from './backup.js'
import { mergeCashFlow } from './cashflow-model.js'
import { mergeMaps } from './deletions.js'
import { APP_VERSION } from '../core/app.js'

export const LINK_PLACEHOLDER = 'https://liste-achats.<votre-sous-domaine>.workers.dev/<clé-secrète>'

export function normalizeConfig(input) {
  if (!input) return null
  /* Coller sur un téléphone abîme parfois le texte : espaces parasites,
     guillemets, retour à la ligne au milieu, et surtout « Https » avec une
     majuscule (autocapitalisation du clavier). On nettoie, et on ne touche
     qu'au schéma : la clé est dans le chemin, donc sensible à la casse. */
  let endpoint = String(input.endpoint || '')
    .replace(/[\u201c\u201d\u2018\u2019"'\u00ab\u00bb`]/g, '')
    .replace(/\s+/g, '')
  endpoint = endpoint.replace(/^HTTPS:\/\//i, 'https://').replace(/\/+$/, '')
  if (!/^https:\/\/[^\s/?#]+\.[^\s/?#]+\/\S+$/.test(endpoint)) return null
  /* Le texte d'exemple ne doit jamais être accepté : il passerait la forme
     du lien puis échouerait en 404. */
  if (endpoint.includes('votre-sous-domaine') || endpoint.includes('clé-secrète')) return null
  return { provider: 'worker', endpoint }
}

/** Un lien privé bien formé donne toujours la lecture et l'écriture. */
export function canWrite(config) {
  return config?.provider === 'worker' && Boolean(config?.endpoint)
}

/** Un 404 signifie « mauvais lien » : le Worker répond 404 hors clé exacte. */
function notFoundMessage() {
  return "Lien privé introuvable (404) — le lien est-il complet, clé comprise ?"
}

function failureMessage(response) {
  const status = response.status
  if (status === 413) return "Liste trop volumineuse pour le lien privé (limite 20 Mo)."
  if (status === 400 || status === 405) return `Lien privé : requête refusée (${status}).`
  if (status === 500) return "Lien privé : erreur du Worker — vérifiez la liaison KV « LIST »."
  return `Lien privé ${status} ${response.statusText || ''}`.trim()
}

function parseDocument(payload) {
  const settings =
    payload && typeof payload === 'object' && payload.settings && typeof payload.settings === 'object'
      ? payload.settings
      : null
  const rev = Number(payload?.rev)
  const version = Number(payload?.version)
  return {
    list: Array.isArray(payload?.products) ? payload.products : [],
    bills: Array.isArray(payload?.bills) ? payload.bills : null,
    expenses:
      payload?.expenses && typeof payload.expenses === 'object' && !Array.isArray(payload.expenses)
        ? payload.expenses
        : null,
    /* `null` = document écrit avant la caisse : l'appareil garde la sienne. */
    cashflow:
      payload?.cashflow && typeof payload.cashflow === 'object' && !Array.isArray(payload.cashflow)
        ? payload.cashflow
        : null,
    /* Pierres tombales : `null` = document écrit avant la v7, donc aucune
       suppression connue du serveur. */
    deleted:
      payload?.deleted && typeof payload.deleted === 'object' && !Array.isArray(payload.deleted)
        ? payload.deleted
        : null,
    settings,
    sha: String(payload?.rev ?? 0),
    rev: Number.isFinite(rev) ? rev : 0,
    /* Version du document publié : 7 = le Worker transporte les dépenses ET
       les suppressions. Un Worker v5 répond `{rev, updatedAt, count}`, donc 5. */
    docVersion: Number.isFinite(version) ? version : 5,
    updatedAt: payload?.updatedAt || null,
  }
}

/**
 * Lit la liste publiée. Une liste absente est signalée par `list: null`
 * (comme un `products.json` inexistant sur GitHub) pour que l'application
 * publie sa liste locale au lieu d'effacer l'écran.
 */
export async function fetchRemoteList(config) {
  if (!config) return { ok: false, list: null, sha: null, status: 'config' }
  let response
  try {
    response = await fetch(config.endpoint, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    })
  } catch (error) {
    return {
      ok: false,
      list: null,
      sha: null,
      status: 'offline',
      message: `Impossible de joindre le lien privé (${String(error?.message || error)})`,
    }
  }

  if (response.status === 404) {
    return { ok: false, list: null, sha: null, status: 'config', message: notFoundMessage() }
  }
  if (!response.ok) {
    return { ok: false, list: null, sha: null, status: 'error', message: failureMessage(response) }
  }

  const payload = await response.json().catch(() => null)
  if (!payload) {
    return { ok: false, list: null, sha: null, status: 'error', message: 'Réponse du lien privé illisible' }
  }
  /* `empty: true` = aucun document publié pour l'instant. */
  if (payload.empty === true) {
    return { ok: true, list: null, bills: null, expenses: null, cashflow: null, deleted: null, sha: '0', rev: 0, docVersion: 0, settings: null, status: 'ok', readOnly: false }
  }

  const contents = parseDocument(payload)
  return { ok: true, ...contents, status: 'ok', readOnly: false }
}

function buildBody(list, settings, bills, expenses, deleted, cashflow) {
  return JSON.stringify({
    version: 8,
    /* Quelle application écrit : le serveur le garde, ce qui permet de
       savoir — sans demander à personne — quel appareil publie encore avec
       une version qui ignore les dépenses. */
    client: APP_VERSION,
    updatedAt: new Date().toISOString(),
    settings: settings || null,
    products: list,
    bills: bills ?? null,
    expenses: expenses && typeof expenses === 'object' && !Array.isArray(expenses) ? expenses : null,
    cashflow: cashflow && typeof cashflow === 'object' && !Array.isArray(cashflow) ? cashflow : null,
    deleted: deleted && typeof deleted === 'object' && !Array.isArray(deleted) ? deleted : null,
  })
}

/** Attend un court instant avant de retenter un conflit (multi-appareils). */
const conflictDelay = (attempt) => new Promise((resolve) => setTimeout(resolve, 80 + attempt * 120))

/** Nombre d'essais sur conflit : deux appareils qui publient en même temps
 *  doivent converger sans afficher d'erreur. */
const MAX_CONFLICT_ATTEMPTS = 4

/**
 * Publie la liste. En cas de conflit (révision plus récente que celle
 * que l'appareil a lue), on fusionne avec l'état distant puis on retente —
 * aucune modification n'est donc écrasée en silence. Factures et dépenses
 * suivent exactement le même chemin, chacune avec leur propre fusion par
 * `id` (l'état distant gagne), et les pierres tombales empêchent un élément
 * supprimé de revenir par la fusion.
 *
 * Plusieurs appareils publient rarement au même instant, mais quand cela
 * arrive le conflit est NORMAL : on réessaie plusieurs fois avant d'en faire
 * une erreur visible. Un seul essai affichait « Lien privé 409 » et laissait
 * croire à une déconnexion.
 *
 * @param {Array|null} bills factures à publier, `null` pour ne rien changer
 * @param {object|null} expenses état des dépenses à publier, `null` pour ne rien changer
 * @param {object|null} deleted registre des suppressions à publier
 * @returns {Promise<{ok:boolean, sha:string|null, rev:number|null, list:Array|null, bills:Array|null, expenses:object|null, deleted:object|null, status:string, message?:string}>}
 */
export async function putRemoteList(config, list, sha, settings, bills, expenses, deleted = null, cashflow = null) {
  if (!config) return { ok: false, sha: null, status: 'config' }
  if (!canWrite(config)) {
    return { ok: false, sha, status: 'config', message: 'Lien privé incomplet.' }
  }

  const send = (payload, rev, payloadBills, payloadExpenses, payloadDeleted, payloadCashflow) =>
    fetch(config.endpoint, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(rev === null || rev === undefined || rev === '' ? {} : { 'X-Rev': String(rev) }),
      },
      body: buildBody(payload, settings, payloadBills, payloadExpenses, payloadDeleted, payloadCashflow),
    })

  let out = list
  let outBills = bills ?? null
  let outExpenses = expenses ?? null
  let outCashflow = cashflow ?? null
  /* Le registre local rencontré dans un 409 s'y ajoute : la publication
     suivante doit emporter les deux, sinon les suppressions de l'autre
     appareil seraient oubliées. */
  let outDeleted = deleted && typeof deleted === 'object' ? { ...deleted } : {}
  let mergedBills = null
  let mergedExpenses = null
  let mergedCashflow = null
  let mergedDeleted = null
  let outRev = sha
  /* Même règle que GitHub : un SHA à jour ne garantit pas une copie locale
     à jour. On relit avant d'écrire pour ne pas écraser la saisie de
     l'autre appareil ; KV étant éventuellement cohérent, on ignore une
     lecture plus ancienne que la révision déjà connue. */
  const latest = await fetchRemoteList(config)
  if (latest.ok && latest.list !== null && (Number(latest.rev) || 0) >= (Number(outRev) || 0)) {
    outDeleted = mergeMaps(outDeleted, latest.deleted)
    /* Le local est l'entrant : une modification locale sur un même id
       gagne, et les lignes vues seulement au distant sont conservées. */
    if (Array.isArray(latest.bills)) {
      outBills = mergeBills(latest.bills, outBills || [], outDeleted).list
    }
    if (latest.expenses) {
      outExpenses = mergeExpenses(latest.expenses, outExpenses || {}, outDeleted).expenses
    }
    if (latest.cashflow) {
      outCashflow = mergeCashFlow(latest.cashflow, outCashflow || {}, outDeleted)
    }
    outRev = latest.sha
    mergedBills = outBills
    mergedExpenses = outExpenses
    mergedCashflow = outCashflow
    mergedDeleted = outDeleted
  }

  let response
  try {
    response = await send(out, outRev, outBills, outExpenses, outDeleted, outCashflow)
  } catch (error) {
    return {
      ok: false,
      sha,
      status: 'offline',
      message: `Impossible de joindre le lien privé (${String(error?.message || error)})`,
    }
  }

  for (let attempt = 0; response.status === 409 && attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
    const current = await response.json().catch(() => null)
    if (!current || !Array.isArray(current.products)) {
      return { ok: false, sha, status: 'error', message: 'Conflit de publication illisible.' }
    }
    if (attempt > 0) await conflictDelay(attempt)
    outDeleted = mergeMaps(outDeleted, current.deleted)
    mergedDeleted = outDeleted
    /* Le document part toujours avec un tableau products vide : pas de fusion produit. */
    if (Array.isArray(current.bills)) {
      mergedBills = mergeBills(outBills || [], current.bills, outDeleted).list
      outBills = mergedBills
    }
    if (current.expenses && typeof current.expenses === 'object' && !Array.isArray(current.expenses)) {
      mergedExpenses = mergeExpenses(outExpenses || {}, current.expenses, outDeleted).expenses
      outExpenses = mergedExpenses
    }
    if (current.cashflow && typeof current.cashflow === 'object' && !Array.isArray(current.cashflow)) {
      mergedCashflow = mergeCashFlow(outCashflow || {}, current.cashflow, outDeleted)
      outCashflow = mergedCashflow
    }
    outRev = String(current.rev ?? 0)
    try {
      response = await send(out, outRev, outBills, outExpenses, outDeleted, outCashflow)
    } catch (error) {
      return {
        ok: false,
        sha,
        status: 'offline',
        message: `Impossible de joindre le lien privé (${String(error?.message || error)})`,
      }
    }
  }

  if (response.status === 404) {
    return { ok: false, sha, status: 'config', message: notFoundMessage() }
  }
  if (response.status === 409) {
    /* Un autre appareil publie plus vite que ce que KV laisse voir. Ce n'est
       pas une panne : on le dit sans « hors ligne », et le prochain
       rafraîchissement republiera la modification (le drapeau `dirty` reste).
       Message distinct pour que l'écran ne parle pas de lien introuvable. */
    return {
      ok: false,
      sha,
      status: 'conflict',
      message: 'Un autre appareil publie en même temps — la modification sera renvoyée automatiquement.',
    }
  }
  if (!response.ok) {
    return { ok: false, sha, status: 'error', message: failureMessage(response) }
  }

  const data = await response.json().catch(() => null)
  const rev = Number(data?.rev)
  /* Un Worker v8 renvoie `version: 8` ; un Worker v5 ne renvoie pas de
     version du tout, donc 5 : c'est ainsi que l'application repère un
     Worker qui reçoit une collection sans la garder. */
  const docVersion = Number.isFinite(Number(data?.version)) ? Number(data.version) : 5
  return {
    ok: true,
    sha: data?.rev === undefined ? sha : String(data.rev),
    rev: Number.isFinite(rev) ? rev : null,
    docVersion,
    list: out === list ? null : out,
    bills: mergedBills,
    expenses: mergedExpenses,
    cashflow: mergedCashflow,
    deleted: mergedDeleted,
    status: 'ok',
  }
}

/**
 * Envoi manuel de la sauvegarde JSON à Telegram, pour tester la
 * configuration. L'envoi quotidien, lui, est fait par le cron du Worker :
 * l'application n'a pas besoin d'être ouverte.
 */
export async function sendTelegramBackup(config) {
  if (!canWrite(config)) {
    return { ok: false, message: "L'envoi Telegram passe par le lien privé : choisissez « Lien privé » comme partage." }
  }
  const url = new URL(config.endpoint)
  url.searchParams.set('telegram', '1')
  let response
  try {
    response = await fetch(url, { method: 'POST', headers: { Accept: 'application/json' } })
  } catch (error) {
    return { ok: false, message: `Impossible de joindre le lien privé (${String(error?.message || error)})` }
  }
  if (response.status === 404) return { ok: false, message: notFoundMessage() }
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload) return { ok: false, message: failureMessage(response) }
  return {
    ok: payload.ok === true,
    message: String(payload.message || (payload.ok === true ? 'Sauvegarde envoyée.' : 'Envoi refusé.')),
  }
}

/** Vérifie le lien sans rien écrire. */
export async function testConnection(config) {
  if (!config) return { ok: false, message: 'Lien incomplet.' }
  let response
  try {
    response = await fetch(config.endpoint, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  } catch {
    return { ok: false, message: 'Impossible de joindre le lien privé — vérifiez votre connexion internet.' }
  }

  if (response.status === 404) return { ok: false, message: notFoundMessage() }
  if (response.status === 500) {
    return { ok: false, message: failureMessage(response) }
  }
  if (!response.ok) return { ok: false, message: failureMessage(response) }

  const payload = await response.json().catch(() => null)
  if (!payload) return { ok: false, message: 'Réponse du lien privé illisible.' }
  if (payload.empty === true) {
    return {
      ok: true,
      writable: true,
      message: 'Lien privé accessible (lecture et écriture) — aucune liste publiée pour l’instant, la vôtre sera envoyée.',
    }
  }
  const count = Array.isArray(payload.products) ? payload.products.length : 0
  return {
    ok: true,
    writable: true,
    message: `Lien privé accessible (lecture et écriture) — ${count} produit(s), révision ${payload.rev ?? 1}.`,
  }
}
