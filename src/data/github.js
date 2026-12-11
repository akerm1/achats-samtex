/* ------------------------------------------------------------------ */
/* Client GitHub — lecture / écriture de products.json via l'API REST  */
/*                                                                     */
/* Le jeton n'est PAS obligatoire :                                   */
/*   - un dépôt public se lit sans jeton (lecture seule) ;             */
/*   - le jeton ne sert qu'à publier les modifications ;               */
/*   - un jeton expiré ne casse donc plus la lecture : il est ignoré  */
/*     et l'application bascule en lecture seule.                      */
/*                                                                     */
/* Le fichier porte TOUT le partage - liste, factures et dépenses -     */
/* exactement comme le document du lien privé. Un conflit              */
/* d'écriture fusionne chaque collection par `id` avant de retenter :   */
/* aucune modification concurrente n'est écrasée en silence.            */
/* ------------------------------------------------------------------ */

import { mergeBills, mergeExpenses } from './backup.js'
import { mergeCashFlow } from './cashflow-model.js'
import { mergeMaps } from './deletions.js'
import { APP_VERSION } from '../core/app.js'

const API = 'https://api.github.com'
export const DATA_PATH = 'products.json'

/* Version du document : 8 = il transporte aussi la caisse (personnes et
   transferts). 7 transportait les dépenses et les pierres tombales. Un
   products.json plus ancien n'a pas de numéro — donc 3, la dernière version
   qui n'emportait que liste, réglages et factures. */
export const DOC_VERSION = 8

export const READ_ONLY_MESSAGE =
  'Lecture seule : un jeton GitHub valide est nécessaire pour publier vos modifications.'

export function normalizeConfig(input) {
  if (!input) return null
  const token = String(input.token || '').trim()
  const owner = String(input.owner || '').trim()
  const repo = String(input.repo || '').trim()
  const branch = String(input.branch || 'main').trim() || 'main'
  /* Sans jeton, la configuration reste valable : dépôt public = lecture seule. */
  if (!owner || !repo) return null
  return { token, owner, repo, branch, tokenRejected: input.tokenRejected === true }
}

/** Le jeton n'est envoyé que s'il est encore accepté par GitHub. */
export function canWrite(config) {
  return Boolean(config?.token) && !config?.tokenRejected
}

/** Dépôt public annoncé par l'application (racine du dépôt servi). */
export const DEFAULTS_FILE = new URL('../../sync-defaults.json', import.meta.url)

/**
 * Dépôt public par défaut, en lecture seule : c'est ce qui permet à un
 * appareil neuf d'ouvrir le lien GitHub et de voir immédiatement la liste
 * partagée, sans jeton et sans configuration.
 * @returns {Promise<{token:string, owner:string, repo:string, branch:string}|null>}
 */
export async function fetchDefaultConfig() {
  try {
    const response = await fetch(DEFAULTS_FILE, { cache: 'no-store' })
    if (!response.ok) return null
    const data = await response.json()
    return normalizeConfig({ owner: data?.owner, repo: data?.repo, branch: data?.branch })
  } catch {
    return null
  }
}

function apiHeaders(config) {
  const headers = { Accept: 'application/vnd.github+json' }
  if (canWrite(config)) headers.Authorization = `token ${config.token}`
  return headers
}

function decodeBase64(encoded) {
  const binary = atob(String(encoded || '').replace(/\s/g, ''))
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder('utf-8').decode(bytes)
}

function encodeBase64(text) {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

function repoUrl(config) {
  return `${API}/repos/${config.owner}/${config.repo}`
}

function contentsUrl(config) {
  return `${repoUrl(config)}/contents/${DATA_PATH}`
}

/** GitHub répond 403 « quota » quand le jeton (ou l'IP) a dépassé la limite. */
function isRateLimited(response) {
  return response.headers.get('x-ratelimit-remaining') === '0'
}

/** Traduit un statut HTTP en message compréhensible pour l'utilisateur. */
function failureMessage(response) {
  const status = response.status
  if (status === 401) return 'Jeton refusé par GitHub'
  if (status === 429 || (status === 403 && isRateLimited(response))) {
    return 'Limite de requêtes GitHub atteinte — réessayez dans quelques minutes.'
  }
  if (status === 403) {
    return 'Jeton refusé par GitHub — activez « Contents: Read and write » sur ce dépôt.'
  }
  if (status >= 500) {
    return 'GitHub est momentanément indisponible — nouvel essai automatique.'
  }
  return `GitHub ${status} ${response.statusText || ''}`.trim()
}

/**
 * Un 404 sur le fichier ne suffit pas à conclure : il peut signifier « fichier
 * absent » (dépot accessible) comme « dépôt invisible pour ce jeton » — GitHub
 * répond 404 à un dépôt privé non autorisé, ou à un nom mal orthographié.
 * @returns {Promise<boolean|null>} `null` si GitHub est injoignable.
 */
async function repoReachable(config) {
  try {
    const response = await fetch(repoUrl(config), { headers: apiHeaders(config), cache: 'no-store' })
    return response.status !== 404
  } catch {
    return null
  }
}

/** Extrait le document complet et le SHA d'une réponse `contents` valide. */
async function readContents(response, config) {
  const data = await response.json()
  /* GitHub ne renvoie `content` que sous 1 Mo : au-delà, `content` est vide
     et le document est pourtant valide. On le lit alors en brut.
     `download_url` est servi par le CDN de GitHub, qui peut rendre une version
     vieille de plusieurs minutes : la fusion « relire avant d'écrire » partait
     alors d'un document périmé et la publication effaçait les saisies des
     autres appareils. On demande donc le fichier en brut à l'API (toujours à
     jour, jeton compris), avec `download_url` en repli. */
  let text = ''
  if (data?.content) {
    try {
      text = decodeBase64(data.content)
    } catch {
      return null
    }
  } else if (data?.download_url && config) {
    try {
      const fresh = await fetch(`${contentsUrl(config)}?ref=${encodeURIComponent(config.branch)}`, {
        headers: { ...apiHeaders(config), Accept: 'application/vnd.github.raw' },
        cache: 'no-store',
      })
      text = fresh.ok ? await fresh.text() : ''
    } catch {
      text = ''
    }
    if (!text) {
      try {
        /* Repli : l'URL brute contourne le cache de l'API via son empreinte. */
        const raw = await fetch(`${data.download_url}?v=${encodeURIComponent(data.sha || '')}`, {
          cache: 'no-store',
        })
        if (!raw.ok) return null
        text = await raw.text()
      } catch {
        return null
      }
    }
  }
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const version = Number(parsed?.version)
  return {
    list: Array.isArray(parsed) ? parsed : Array.isArray(parsed?.products) ? parsed.products : [],
    settings: parsed && typeof parsed === 'object' && parsed.settings ? parsed.settings : null,
    /* `null` = collection absente du fichier (document d'avant son
       existence) : l'appareil garde la sienne au lieu de la perdre. */
    bills: Array.isArray(parsed?.bills) ? parsed.bills : null,
    expenses:
      parsed?.expenses && typeof parsed.expenses === 'object' && !Array.isArray(parsed.expenses)
        ? parsed.expenses
        : null,
    /* `null` = document écrit avant la caisse : l'appareil garde la sienne. */
    cashflow:
      parsed?.cashflow && typeof parsed.cashflow === 'object' && !Array.isArray(parsed.cashflow)
        ? parsed.cashflow
        : null,
    /* `null` = fichier écrit avant la v7, donc aucune suppression connue. */
    deleted:
      parsed?.deleted && typeof parsed.deleted === 'object' && !Array.isArray(parsed.deleted)
        ? parsed.deleted
        : null,
    docVersion: Number.isFinite(version) ? version : 3,
    sha: data.sha,
  }
}

/**
 * Lit le document distant (liste, factures, dépenses + réglages).
 *
 * Si GitHub refuse le jeton (401 « Bad credentials », cas d'un jeton expiré),
 * on réessaie une seule fois en anonyme : si le dépôt est public, la lecture
 * reste possible et l'application continue de fonctionner.
 * @returns {Promise<{ok:boolean, list:Array|null, bills:Array|null, expenses:object|null, settings:object|null, sha:string|null, docVersion:number, status:string, message?:string, tokenRejected?:boolean}>}
 */
export async function fetchRemoteList(config) {
  if (!config) return { ok: false, list: null, sha: null, status: 'config' }
  const url = `${contentsUrl(config)}?ref=${encodeURIComponent(config.branch)}`
  let response
  try {
    response = await fetch(url, { headers: apiHeaders(config), cache: 'no-store' })
  } catch (error) {
    return {
      ok: false,
      list: null,
      sha: null,
      status: 'offline',
      message: `Impossible de joindre GitHub (${String(error?.message || error)})`,
    }
  }

  if (response.status === 404) {
    const reachable = await repoReachable(config)
    if (reachable === false) {
      return {
        ok: false,
        list: null,
        sha: null,
        status: 'config',
        message: `Dépôt « ${config.owner}/${config.repo} » introuvable ou inaccessible — vérifiez le nom et l'accès du jeton.`,
      }
    }
    if (reachable === null) {
      return { ok: false, list: null, sha: null, status: 'offline', message: 'Impossible de joindre GitHub.' }
    }
    return { ok: true, list: null, bills: null, expenses: null, cashflow: null, deleted: null, sha: null, docVersion: 0, status: 'ok', readOnly: !canWrite(config) }
  }

  if (response.status === 401 && canWrite(config)) {
    /* Jeton expiré ou révoqué : on tente la lecture anonyme. */
    const anonymous = await fetch(url, { headers: apiHeaders({ ...config, tokenRejected: true }), cache: 'no-store' }).catch(
      () => null,
    )
    if (anonymous?.ok) {
      const contents = await readContents(anonymous, { ...config, tokenRejected: true })
      if (contents) return { ...contents, ok: true, status: 'ok', readOnly: true, tokenRejected: true }
    }
  }

  if (response.status === 401 || response.status === 403 || response.status === 429) {
    return {
      ok: false,
      list: null,
      sha: null,
      status: 'config',
      tokenRejected: response.status === 401 && Boolean(config.token),
      message: failureMessage(response),
    }
  }
  if (!response.ok) {
    return {
      ok: false,
      list: null,
      sha: null,
      status: 'error',
      /* 5xx = incident GitHub, pas une erreur de configuration : l'appareil
         réessaie tout seul avant d'afficher une alerte. */
      transient: response.status >= 500,
      message: failureMessage(response),
    }
  }

  const contents = await readContents(response, config)
  if (!contents) {
    return { ok: false, list: null, sha: null, status: 'error', message: 'products.json illisible' }
  }
  return { ...contents, ok: true, status: 'ok', readOnly: !canWrite(config) }
}

/**
 * Écrit le document distant (crée le fichier au besoin, retente en cas de conflit).
 * `settings` (réglages partagés) est inclus dans le même fichier quand fourni.
 * Factures et dépenses suivent le même chemin, chacune avec sa propre
 * fusion par `id` en cas de conflit (l'état distant gagne).
 * @param {Array|null} bills factures à publier, `null` pour ne rien changer
 * @param {object|null} expenses état des dépenses à publier, `null` pour ne rien changer
 * @returns {Promise<{ok:boolean, sha:string|null, docVersion:number, list:Array|null, bills:Array|null, expenses:object|null, status:string, message?:string}>}
 */
export async function putRemoteList(config, list, sha, settings, bills, expenses, deleted = null, cashflow = null) {
  if (!config) return { ok: false, sha: null, status: 'config' }
  /* Sans jeton (ou jeton refusé), GitHub refusera l'écriture : inutile
     d'envoyer la requête, et l'utilisateur garde sa liste locale intacte. */
  if (!canWrite(config)) {
    return {
      ok: false,
      sha,
      status: 'config',
      tokenRejected: Boolean(config.token),
      message: config.token
        ? `${READ_ONLY_MESSAGE} (le jeton enregistré a été refusé par GitHub.)`
        : READ_ONLY_MESSAGE,
    }
  }
  const url = contentsUrl(config)

  let outList = list
  let outBills = bills ?? null
  let outExpenses =
    expenses && typeof expenses === 'object' && !Array.isArray(expenses) ? expenses : null
  let outCashflow =
    cashflow && typeof cashflow === 'object' && !Array.isArray(cashflow) ? cashflow : null
  let outDeleted = deleted && typeof deleted === 'object' ? { ...deleted } : {}
  let mergedBills = null
  let mergedExpenses = null
  let mergedCashflow = null
  let mergedDeleted = null

  /* Deux appareils écrivent le même fichier. Un SHA à jour ne prouve pas
     que notre copie locale est à jour : un appareil resté ouvert avec une
     ancienne liste peut écraser une saisie faite entre-temps (constaté :
     une facture ajoutée disparaît ~1 min plus tard, sans pierre tombale).
     On relit donc le document AVANT chaque écriture et on fusionne par id,
     exactement comme sur un 409 — la fusion est la même, le délai en moins. */
  const latest = await fetchRemoteList(config)
  if (latest.ok && latest.list !== null) {
    outDeleted = mergeMaps(outDeleted, latest.deleted)
    /* Le local est l'entrant : sur un même id, sa dernière modification
       gagne ; les lignes absentes du local mais présentes au distant sont
       conservées par l'union. */
    if (Array.isArray(latest.bills)) {
      outBills = mergeBills(latest.bills, outBills || [], outDeleted).list
    }
    if (latest.expenses) {
      outExpenses = mergeExpenses(latest.expenses, outExpenses || {}, outDeleted).expenses
    }
    if (latest.cashflow) {
      outCashflow = mergeCashFlow(latest.cashflow, outCashflow || {}, outDeleted)
    }
    sha = latest.sha
    mergedBills = outBills
    mergedExpenses = outExpenses
    mergedCashflow = outCashflow
    mergedDeleted = outDeleted
  }

  const buildBody = (ref) => {
    const payload = JSON.stringify(
      {
        version: DOC_VERSION,
        /* Quelle application écrit : le document dit ainsi, sans demander à
           personne, quel appareil publie encore une version ancienne. */
        client: APP_VERSION,
        updatedAt: new Date().toISOString(),
        settings: settings || null,
        products: outList,
        bills: outBills,
        expenses: outExpenses,
        cashflow: outCashflow,
        deleted: outDeleted,
      },
      null,
      2,
    )
    const body = {
      message: "Mise à jour de la liste d'achats",
      content: encodeBase64(payload),
      branch: config.branch,
    }
    if (ref) body.sha = ref
    return body
  }

  const send = (ref) =>
    fetch(url, {
      method: 'PUT',
      headers: { ...apiHeaders(config), 'Content-Type': 'application/json' },
      body: JSON.stringify(buildBody(ref)),
    })

  /* Ce que la fusion a retenu : le store l'adopte pour que l'écran et le
     document distant affichent exactement la même chose. */
  const success = (data, ref) => ({
    ok: true,
    sha: data.content?.sha || ref,
    status: 'ok',
    docVersion: DOC_VERSION,
    list: outList === list ? null : outList,
    bills: mergedBills,
    expenses: mergedExpenses,
    cashflow: mergedCashflow,
    deleted: mergedDeleted,
  })

  let response
  try {
    response = await send(sha)
  } catch (error) {
    return {
      ok: false,
      sha,
      status: 'offline',
      message: `Impossible de joindre GitHub (${String(error?.message || error)})`,
    }
  }

  if (response.ok) {
    const data = await response.json()
    return success(data, sha)
  }

  if (response.status === 401 || response.status === 403 || response.status === 429) {
    return { ok: false, sha, status: 'config', message: failureMessage(response) }
  }

  /* Fichier ou branche absent : on retente sans SHA. */
  if (response.status === 404) {
    const retry = await send(null)
    if (retry.ok) {
      const data = await retry.json()
      return success(data, null)
    }
    if (retry.status === 401 || retry.status === 403 || retry.status === 429) {
      return { ok: false, sha, status: 'config', message: failureMessage(retry) }
    }
    if (retry.status === 404) {
      const reachable = await repoReachable(config)
      if (reachable === false) {
        return {
          ok: false,
          sha,
          status: 'config',
          message: `Dépôt « ${config.owner}/${config.repo} » introuvable ou inaccessible — vérifiez le nom et l'accès du jeton.`,
        }
      }
    }
    return { ok: false, sha, status: 'error', transient: retry.status >= 500, message: failureMessage(retry) }
  }

  /* Conflit d'écriture : on relit la version fraîche, on fusionne chaque
     collection par `id`, puis on retente sur le SHA frais. Plusieurs
     appareils peuvent publier en même temps : on réessaie quelques fois
     avant d'annoncer une erreur, sinon un simple conflit ressemble à une
     déconnexion. */
  for (let attempt = 0; (response.status === 409 || response.status === 422) && attempt < 4; attempt += 1) {
    const fresh = await fetchRemoteList(config)
    if (!fresh.ok || fresh.list === null) {
      return {
        ok: false,
        sha,
        status: fresh.status === 'config' ? 'config' : 'error',
        message: fresh.message || 'products.json introuvable sur GitHub',
      }
    }
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 80 + attempt * 120))
    outDeleted = mergeMaps(outDeleted, fresh.deleted)
    mergedDeleted = outDeleted
    if (Array.isArray(fresh.bills)) {
      mergedBills = mergeBills(outBills || [], fresh.bills, outDeleted).list
      outBills = mergedBills
    }
    if (fresh.expenses && typeof fresh.expenses === 'object') {
      mergedExpenses = mergeExpenses(outExpenses || {}, fresh.expenses, outDeleted).expenses
      outExpenses = mergedExpenses
    }
    if (fresh.cashflow && typeof fresh.cashflow === 'object') {
      mergedCashflow = mergeCashFlow(outCashflow || {}, fresh.cashflow, outDeleted)
      outCashflow = mergedCashflow
    }
    const retry = await send(fresh.sha)
    if (retry.ok) {
      const data = await retry.json()
      return success(data, fresh.sha)
    }
    response = retry
  }
  if (response.status === 409 || response.status === 422) {
    return {
      ok: false,
      sha,
      status: 'conflict',
      message: 'Un autre appareil publie en même temps — la modification sera renvoyée automatiquement.',
    }
  }

  return {
    ok: false,
    sha,
    status: 'error',
    transient: response.status >= 500,
    message: failureMessage(response),
  }
}

/** Vérifie la configuration sans rien écrire. */
export async function testConnection(config) {
  if (!config) return { ok: false, message: 'Configuration incomplète.' }
  const url = `${contentsUrl(config)}?ref=${encodeURIComponent(config.branch)}`
  let response
  try {
    response = await fetch(url, { headers: apiHeaders(config), cache: 'no-store' })
  } catch {
    return { ok: false, message: 'Impossible de joindre GitHub — vérifiez votre connexion internet.' }
  }

  if (response.ok) {
    return canWrite(config)
      ? { ok: true, message: `Connexion réussie à « ${config.owner}/${config.repo} » (lecture et écriture).` }
      : {
          ok: true,
          message: `Dépôt public « ${config.owner}/${config.repo} » accessible en lecture seule. ${
            config.token ? 'Le jeton enregistré a été refusé par GitHub.' : 'Ajoutez un jeton pour publier vos modifications.'
          }`,
        }
  }

  /* Même logique que la lecture : un jeton refusé n'empêche pas de lire. */
  if (response.status === 401 && canWrite(config)) {
    const anonymous = await fetch(url, {
      headers: apiHeaders({ ...config, tokenRejected: true }),
      cache: 'no-store',
    }).catch(() => null)
    if (anonymous?.ok) {
      return {
        ok: true,
        readOnly: true,
        tokenRejected: true,
        message: `Dépôt public accessible, mais le jeton a été refusé : lecture seule. ${
          READ_ONLY_MESSAGE
        }`,
      }
    }
  }

  if (response.status === 404) {
    const reachable = await repoReachable(config)
    if (reachable === false) {
      return {
        ok: false,
        message: `Dépôt « ${config.owner}/${config.repo} » introuvable ou inaccessible — vérifiez le nom et l'accès du jeton.`,
      }
    }
    if (reachable === null) {
      return { ok: false, message: 'Impossible de joindre GitHub — vérifiez votre connexion internet.' }
    }
    return {
      ok: true,
      message: `${DATA_PATH} sera créé à la première modification.${
        canWrite(config) ? '' : ' (lecture seule : un jeton est nécessaire pour l\'écrire.)'
      }`,
    }
  }
  return { ok: false, message: failureMessage(response) }
}
