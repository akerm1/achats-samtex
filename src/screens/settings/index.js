/* ------------------------------------------------------------------ */
/* Vue Réglages — nouvelle architecture avec sidebar                    */
/* ------------------------------------------------------------------ */

import { $, esc, formatDate, formatRelative, readableBytes } from '../../core/utils.js'
import { THEMES, getThemePreference } from '../../core/theme.js'
import { isPersisted, storage } from '../../core/storage.js'
import { toast } from '../../core/feedback.js'
import { exportJSON, parseBackup } from '../../data/backup.js'
import { EXPORT_FORMATS, formatOf } from '../../data/exporter.js'
import { EXPORT_SCOPES } from '../../data/export-tables.js'
import { EXPORT_PERIODS, getAutoExport, isDue, nextRunAt, supportsDestination } from '../../app/autoexport.js'
import { getExpenses, importExpenses } from '../../data/expenses-store.js'
import { importCashFlow } from '../../data/cashflow-store.js'
import { LINK_PLACEHOLDER, fetchDefaultConfig, normalizeConfig, sendTelegramBackup, testConnection } from '../../data/sync.js'
import {
  getBills,
  getConfig,
  getLastSyncAt,
  getState,
  importBills,
  isLoaded,
  saveConfig,
  setPrefs,
  setSyncMessage,
} from '../../data/store.js'
import { checkForUpdate, getUpdateState, installUpdate } from '../../core/update.js'
import { APP_RELEASE, APP_VERSION } from '../../core/app.js'
import { isInstalled } from '../../ui/shell.js'
import { icon } from '../../ui/icons.js'
import { deferWhileEditing, loadingBlock } from '../../ui/dialog.js'

export { APP_VERSION }

let host = null
let signature = null
let defaults = null

const STATUS_CLASS = {
  ready: 'status-badge--ready',
  local: '',
  connecting: 'status-badge--syncing',
  saving: 'status-badge--syncing',
  offline: 'status-badge--warning',
  error: 'status-badge--error',
}

const SECTIONS = [
  { id: 'appearance', label: 'Apparence', icon: 'sun' },
  { id: 'sync', label: 'Synchronisation', icon: 'cloud' },
  { id: 'data', label: 'Données', icon: 'database' },
  { id: 'export', label: 'Export', icon: 'download' },
  { id: 'backup', label: 'Sauvegardes', icon: 'shield' },
  { id: 'about', label: 'À propos', icon: 'info' },
]

function renderSidebar() {
  return `
    <nav class="settings-sidebar" role="navigation" aria-label="Catégories de réglages">
      <ul class="settings-nav">
        ${SECTIONS.map((s, i) => `
          <li>
            <button type="button"
              class="settings-nav-item${i === 0 ? ' is-active' : ''}"
              data-section="${s.id}"
              role="tab"
              aria-selected="${i === 0}">
              ${icon(s.icon, 18)}
              <span>${esc(s.label)}</span>
            </button>
          </li>
        `).join('')}
      </ul>
      <div class="settings-sidebar-footer">
        <span class="settings-version">v${APP_VERSION}</span>
      </div>
    </nav>
  `
}

function renderAppearancePanel() {
  const preference = getThemePreference()
  return `
    <div class="settings-panel" id="panel-appearance" role="tabpanel">
      <header class="panel-header">
        <h2>Apparence</h2>
        <p>Choisissez l'aspect de l'application sur cet appareil.</p>
      </header>

      <div class="settings-card">
        <div class="card-header">
          ${icon('palette', 20)}
          <div>
            <h3>Thème</h3>
            <p>Clair, sombre, ou suivant le système.</p>
          </div>
        </div>
        <div class="card-body">
          <div class="theme-options" role="radiogroup" aria-label="Thème">
            ${THEMES.map(item => `
              <button type="button"
                class="theme-option${item.value === preference ? ' is-active' : ''}"
                data-theme-choice="${item.value}"
                role="radio"
                aria-checked="${item.value === preference}">
                ${icon(item.icon, 20)}
                <span>${esc(item.label)}</span>
              </button>
            `).join('')}
          </div>
        </div>
      </div>
    </div>
  `
}

function providerSwitch(selected) {
  return `
    <fieldset class="provider-picker">
      <legend>Enregistrer les données dans…</legend>
      <div class="provider-options" role="radiogroup" aria-label="Mode de partage">
        <button type="button" role="radio" aria-checked="${selected === 'github'}" data-provider-choice="github"
          class="provider-option${selected === 'github' ? ' is-active' : ''}">
          ${icon('cloud', 20)}
          <div>
            <strong>GitHub</strong>
            <span>Dépôt + jeton d'accès</span>
          </div>
        </button>
        <button type="button" role="radio" aria-checked="${selected === 'worker'}" data-provider-choice="worker"
          class="provider-option${selected === 'worker' ? ' is-active' : ''}">
          ${icon('link', 20)}
          <div>
            <strong>Lien privé</strong>
            <span>Une seule adresse à copier</span>
          </div>
        </button>
      </div>
    </fieldset>
  `
}

function githubFields(config) {
  const owner = draft.owner ?? config?.owner ?? defaults?.owner ?? ''
  const repo = draft.repo ?? config?.repo ?? defaults?.repo ?? ''
  const branch = draft.branch ?? config?.branch ?? defaults?.branch ?? 'main'
  const token = draft.token ?? config?.token ?? ''
  return `
    <div class="fields-grid">
      <div class="field">
        <label for="setting-owner">Compte GitHub</label>
        <input class="input" id="setting-owner" autocomplete="off" spellcheck="false"
               autocapitalize="off" autocorrect="off" placeholder="votre-compte"
               value="${esc(owner)}">
      </div>
      <div class="field">
        <label for="setting-repo">Dépôt</label>
        <input class="input" id="setting-repo" autocomplete="off" spellcheck="false"
               autocapitalize="off" autocorrect="off" placeholder="achats-test"
               value="${esc(repo)}">
      </div>
      <div class="field">
        <label for="setting-branch">Branche</label>
        <input class="input" id="setting-branch" autocomplete="off" spellcheck="false"
               autocapitalize="off" autocorrect="off" placeholder="main"
               value="${esc(branch)}">
      </div>
      <div class="field">
        <label for="setting-token">Jeton GitHub — collez-le ici</label>
        <input class="input" id="setting-token" type="password" autocomplete="off" spellcheck="false"
               autocapitalize="off" autocorrect="off" placeholder="github_pat_…"
               value="${esc(token)}">
      </div>
    </div>
    <p class="field-hint">
      <strong>Où trouver le jeton :</strong> GitHub → Settings → Developer settings → Fine-grained
      tokens → Generate new token. Choisissez le dépôt <code>${esc(repo || 'achats-test')}</code> et le droit
      <strong>Contents : Read and write</strong>. Il reste sur cet appareil et n'est jamais publié.
      Sans jeton, un dépôt public reste lisible, mais rien ne peut être publié.
    </p>
  `
}

function workerFields(config) {
  return `
    <div class="fields-grid">
      <div class="field field--wide">
        <label for="setting-endpoint">Votre lien privé</label>
        <input class="input" id="setting-endpoint" autocomplete="off" spellcheck="false"
               autocapitalize="off" autocorrect="off" inputmode="url"
               placeholder="${esc(LINK_PLACEHOLDER)}"
               value="${esc(draft.endpoint ?? config?.endpoint ?? '')}">
      </div>
    </div>
    <p class="field-hint">
      Un lien privé est une adresse qui contient elle-même votre clé, par exemple
      <code>https://liste-achats.mon-sous-domaine.workers.dev/x7k2…</code>. Il n'y a
      <strong>ni jeton, ni expiration, ni droit à cocher</strong> : vous collez le lien une fois par appareil.
      <br />Ce lien <em>est</em> votre mot de passe : ne le publiez pas. Le réglage du Worker est expliqué dans le
      <code>README.md</code> du dépôt de l'application.
    </p>
  `
}

let draft = {}

function selectedProvider(config = getConfig()) {
  return draft.provider || (config?.provider === 'worker' ? 'worker' : 'github')
}

function renderSyncPanel() {
  const config = getConfig()
  const { status, statusLabel, message, messageKind, readOnly } = getState()
  const lastSyncAt = getLastSyncAt()
  const selected = selectedProvider(config)
  const expenses = getExpenses().expenses.length
  const description =
    selected === 'worker'
      ? 'Les factures, les dépenses et la caisse sont enregistrées dans votre <strong>lien privé</strong> : les mêmes données s\'affichent sur tous vos appareils, au rafraîchissement de la page ou d\'un clic sur « Synchroniser ».'
      : 'Les factures, les dépenses et la caisse sont enregistrées dans le fichier <code>products.json</code> d\'un <strong>dépôt GitHub</strong> : les mêmes données s\'affichent sur tous vos appareils, au rafraîchissement de la page ou d\'un clic sur « Synchroniser ».'
  const connection =
    config?.provider === 'worker'
      ? 'Connecté à votre lien privé.'
      : config?.owner
        ? `Connecté au dépôt <strong>${esc(config.owner)}/${esc(config.repo)}</strong>${readOnly ? ' — lecture seule, ajoutez un jeton pour publier.' : ' — lecture et écriture.'}`
        : 'Aucun partage connecté : tout reste sur cet appareil.'

  return `
    <div class="settings-panel" id="panel-sync" role="tabpanel">
      <header class="panel-header">
        <h2>Synchronisation</h2>
        <p>Partagez vos données entre appareils via GitHub ou un lien privé Worker.</p>
      </header>

      <div class="settings-card">
        <div class="card-header">
          ${icon('cloud', 20)}
          <div>
            <h3>Partage entre appareils</h3>
            <p>${description} ${connection}</p>
          </div>
        </div>
        <div class="card-body">
          <form id="share-form" class="share-form">
            ${providerSwitch(selected)}
            ${selected === 'worker' ? workerFields(config) : githubFields(config)}

            <div class="form-actions">
              <span class="form-message${messageKind ? ` is-${messageKind}` : ''}" data-role="github-status">${message ? esc(message) : ''}</span>
              <button type="button" class="btn btn--ghost" data-action="test-share">${icon('link', 14)} Tester la connexion</button>
              <button type="submit" class="btn btn--primary">${icon('save', 14)} Enregistrer</button>
              ${config
                ? `<button type="button" class="btn btn--secondary" data-action="sync-now">${icon('refresh', 14)} Synchroniser</button>
                   <button type="button" class="btn btn--danger" data-action="disconnect-github">${icon('x', 14)} Déconnecter</button>`
                : ''}
            </div>
          </form>

          <div class="status-grid">
            <div class="status-item">
              <span class="status-label">État</span>
              <span class="status-value"><span class="status-badge ${STATUS_CLASS[status] || ''}" data-role="github-state">${esc(statusLabel)}</span></span>
            </div>
            <div class="status-item">
              <span class="status-label">Dernière synchro</span>
              <span class="status-value">${lastSyncAt ? esc(formatRelative(lastSyncAt)) : '—'}</span>
            </div>
            <div class="status-item">
              <span class="status-label">Factures</span>
              <span class="status-value">${getBills().length}</span>
            </div>
            <div class="status-item">
              <span class="status-label">Dépenses</span>
              <span class="status-value">${expenses}</span>
            </div>
            <div class="status-item">
              <span class="status-label">${config?.provider === 'worker' ? 'Lien privé' : 'Accès GitHub'}</span>
              <span class="status-value"><span class="status-badge ${readOnly ? 'status-badge--warning' : 'status-badge--ready'}">${readOnly ? 'Lecture seule' : 'Lecture + écriture'}</span></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `
}

function renderDataPanel() {
  return `
    <div class="settings-panel" id="panel-data" role="tabpanel">
      <header class="panel-header">
        <h2>Données</h2>
        <p>Sauvegardez, importez ou effacez vos données locales.</p>
      </header>

      <div class="settings-card">
        <div class="card-header">
          ${icon('download', 20)}
          <div>
            <h3>Sauvegarde JSON</h3>
            <p>Exportez tout (factures, dépenses, caisse) dans un fichier unique.</p>
          </div>
        </div>
        <div class="card-body">
          <div class="action-row">
            <button type="button" class="btn btn--primary" data-action="export-json">${icon('save', 14)} Sauvegarder (JSON)</button>
            <button type="button" class="btn btn--secondary" data-action="import-json">${icon('upload', 14)} Importer</button>
            <select class="select" data-role="import-mode" aria-label="Mode d'import" style="max-width: 260px;">
              <option value="merge">Fusionner avec les données</option>
              <option value="replace">Remplacer toutes les données</option>
            </select>
            <input type="file" accept=".json,application/json" data-role="import-file" hidden>
          </div>
        </div>
      </div>

      <div class="settings-card settings-card--danger">
        <div class="card-header">
          ${icon('trash', 20)}
          <div>
            <h3>Vider les factures</h3>
            <p>Supprime ${getBills().length} facture${getBills().length > 1 ? 's' : ''} de cet appareil${getConfig() ? ' et du fichier de partage' : ''}. Pensez à exporter une sauvegarde avant.</p>
          </div>
        </div>
        <div class="card-body">
          <button type="button" class="btn btn--danger" data-action="clear-all">${icon('trash', 14)} Tout supprimer</button>
        </div>
      </div>
    </div>
  `
}

function renderExportPanel() {
  const config = getAutoExport()
  const due = isDue(config)
  const next = nextRunAt(config)
  const supported = supportsDestination()
  const options = (list, current) =>
    list.map(item => `<option value="${item.value}"${item.value === current ? ' selected' : ''}>${esc(item.label)}</option>`).join('')

  const state = config.lastAt ? `Dernier export ${formatRelative(config.lastAt)}` : 'Aucun export pour le moment'
  const nextLine = config.period === 'off' ? '' : next ? ` · prochain ${formatDate(next.toISOString())}` : ''
  const dueLine = due ? `<span class="status-badge status-badge--warning" data-role="export-due">Export dû</span>` : ''
  const extension = formatOf(config.format).extension
  const matches = config.name.toLowerCase().endsWith('.' + extension)
  const fileLine = config.name
    ? matches
      ? `Fichier : <strong>${esc(config.name)}</strong> — réécrit à chaque échéance.`
      : `Fichier : <strong>${esc(config.name)}</strong> — ne correspond pas au format. Reprenez « Choisir un fichier ».`
    : supported
      ? "Choisissez un fichier une fois : il sera mis à jour automatiquement."
      : "Ce navigateur ne peut pas réécrire un fichier seul."

  return `
    <div class="settings-panel" id="panel-export" role="tabpanel">
      <header class="panel-header">
        <h2>Export Excel &amp; CSV</h2>
        <p>Un fichier pour tableur, avec une feuille par table et un résumé. CSV : point-virgule, virgule décimale.</p>
      </header>

      <div class="settings-card">
        <div class="card-header">
          ${icon('settings', 20)}
          <div>
            <h3>Configuration</h3>
            <p>Contenu, format et rythme de l'export automatique.</p>
          </div>
        </div>
        <div class="card-body">
          <div class="fields-grid fields-grid--3">
            <div class="field">
              <label>Contenu</label>
              <select class="select" data-action="set-export-scope" aria-label="Contenu de l'export">
                ${options(EXPORT_SCOPES, config.scope)}
              </select>
            </div>
            <div class="field">
              <label>Format</label>
              <select class="select" data-action="set-export-format" aria-label="Format de l'export">
                ${options(EXPORT_FORMATS, config.format)}
              </select>
            </div>
            <div class="field">
              <label>Rythme</label>
              <select class="select" data-action="set-export-period" aria-label="Rythme de l'export automatique">
                ${options(EXPORT_PERIODS, config.period)}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="card-header">
          ${icon('download', 20)}
          <div>
            <h3>Actions</h3>
            <p>Exportez maintenant ou choisissez un fichier cible.</p>
          </div>
        </div>
        <div class="card-body">
          <div class="action-row">
            <button type="button" class="btn btn--primary" data-action="export-now">
              ${icon('download', 14)} Télécharger maintenant
            </button>
            ${supported
              ? `<button type="button" class="btn btn--secondary" data-action="pick-export-file">
                   ${icon('save', 14)} ${config.name ? 'Changer de fichier' : 'Choisir un fichier'}
                 </button>`
              : ''}
            ${due
              ? `<button type="button" class="btn btn--secondary" data-action="export-due-now">
                   ${icon('refresh', 14)} Enregistrer l'export dû
                 </button>`
              : ''}
          </div>
          <p class="export-state">${dueLine} ${state}${nextLine}</p>
          <p class="setting-sub">${fileLine}</p>
        </div>
      </div>
    </div>
  `
}

function renderBackupPanel() {
  const worker = getConfig()?.provider === 'worker'
  return `
    <div class="settings-panel" id="panel-backup" role="tabpanel">
      <header class="panel-header">
        <h2>Sauvegarde Telegram</h2>
        <p>${worker
          ? `Chaque jour, votre lien privé envoie le document publié en JSON à votre bot Telegram — même application fermée. Le bot et l'heure se règlent dans <code>worker/setup.ps1</code> (ou secrets Cloudflare <code>TELEGRAM_BOT_TOKEN</code> et <code>TELEGRAM_CHAT_ID</code>).`
          : `Disponible avec le partage <strong>Lien privé</strong> : le Worker Cloudflare envoie le fichier chaque jour, l'application n'a pas besoin d'être ouverte.`
        }</p>
      </header>

      ${worker
        ? `
        <div class="settings-card">
          <div class="card-header">
            ${icon('send', 20)}
            <div>
              <h3>Test d'envoi</h3>
              <p>Envoyez une sauvegarde immédiate pour vérifier la configuration.</p>
            </div>
          </div>
          <div class="card-body">
            <button type="button" class="btn btn--secondary" data-action="telegram-now">
              ${icon('send', 14)} Envoyer maintenant
            </button>
          </div>
        </div>
        `
        : ''}
    </div>
  `
}

function renderAboutPanel() {
  const persistent = storage.isPersistent()
  const state = getState()
  const { bytes = 0, photos = 0, photoBytes = 0, separated = false } = state.usage || {}
  const bills = state.bills?.length || 0
  const full = Boolean(state.storageFull)
  const hasPhotos = photos > 0
  const ceiling = full ? 0 : Math.max(0, Math.round(80 - (bytes / (10 * 1024 * 1024)) * 100))
  const photoShare = separated && bytes ? Math.round((photoBytes / bytes) * 100) : 0
  const sharedBytes = bytes + photoBytes
  const heavy = sharedBytes > 10 * 1024 * 1024

  return `
    <div class="settings-panel" id="panel-about" role="tabpanel">
      <header class="panel-header">
        <h2>À propos</h2>
        <p>Informations sur l'application, le stockage et les raccourcis.</p>
      </header>

      ${full
        ? `<div class="settings-card settings-card--warning">
             <div class="card-body">
               <strong>Stockage du navigateur plein.</strong> Vos photos ne sont plus enregistrées sur cet appareil :
               les données s'affichent encore, mais elles seront perdues à la fermeture.
               Exportez une sauvegarde JSON, puis retirez des photos.
             </div>
           </div>`
        : ''}

      <div class="settings-card">
        <div class="card-header">
          ${icon('shield', 20)}
          <div>
            <h3>Application</h3>
            <p>Version <strong>${APP_VERSION}</strong> · PWA statique, sans dépendance ni build.</p>
          </div>
        </div>
        <div class="card-body">
          <div class="badges-row">
            <span class="status-badge ${isInstalled() ? 'status-badge--ready' : ''}">${isInstalled() ? 'Installée' : 'Navigateur'}</span>
            <span class="status-badge ${full ? 'status-badge--warning' : persistent ? 'status-badge--ready' : 'status-badge--warning'}">
              ${full ? 'Stockage plein' : persistent ? 'Stockage local actif' : 'Stockage limité'}
            </span>
            ${heavy ? `<span class="status-badge status-badge--warning" title="Les envois deviennent lents ; retirez d'anciens tickets.">Partage volumineux (${readableBytes(sharedBytes)})</span>` : ''}
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="card-header">
          ${icon('chart', 20)}
          <div>
            <h3>Stockage sur cet appareil</h3>
            <p><span data-role="storage-usage">${bills} facture${bills > 1 ? 's' : ''} · ${photos} photo${photos > 1 ? 's' : ''}${hasPhotos ? (separated ? ` (${readableBytes(photoBytes)} hors du stockage texte)` : ` (${photoShare} % du poids)`) : ''}</span></p>
            <p class="setting-sub" data-role="storage-quota">Espace accordé par le navigateur : mesure en cours…</p>
            <p class="setting-sub" data-role="storage-detail">
              ${separated
                ? `Données : ${readableBytes(bytes)}${hasPhotos ? ` · photos : ${readableBytes(photoBytes)} stockées à part, hors de la limite du navigateur.` : ''}`
                : `Données : ${readableBytes(bytes)} sur cet appareil${hasPhotos ? ', photos comprises.' : '.'} ${full ? '' : `Environ ${ceiling} % de marge restante.`}`
              }
            </p>
          </div>
        </div>
        <div class="card-body"></div>
      </div>

      <div class="settings-card">
        <div class="card-header">
          ${icon('sparkles', 20)}
          <div>
            <h3>Raccourcis clavier</h3>
            <p><code>/</code> rechercher · <code>Échap</code> fermer · <code>1-5</code> changer de vue · <code>S</code> synchroniser.</p>
          </div>
        </div>
        <div class="card-body"></div>
      </div>

      <div class="settings-card">
        <div class="card-header">
          ${icon('refresh', 20)}
          <div>
            <h3>Mise à jour</h3>
            <p>Vérifiez et installez la dernière version depuis GitHub.</p>
          </div>
        </div>
        <div class="card-body" id="update-card-body">
          ${updateTileContent()}
        </div>
      </div>

      ${!isInstalled()
        ? `<div class="settings-card">
             <div class="card-header">
               ${icon('download', 20)}
               <div>
                 <h3>Installer sur le téléphone</h3>
                 <p>Téléchargez l'application sur votre écran d'accueil : icône dédiée, démarrage sans navigateur et hors-ligne.</p>
               </div>
             </div>
             <div class="card-body">
               <button type="button" class="btn btn--primary" data-action="install-app">${icon('download', 14)} Installer</button>
             </div>
           </div>`
        : ''}
    </div>
  `
}

function updateTileContent() {
  const { current, published, available, checking, installing, offline } = getUpdateState()
  const busy = checking || installing
  const label = installing
    ? 'Installation…'
    : checking
      ? 'Recherche…'
      : available
        ? `Installer la mise à jour ${esc(published)}`
        : 'Rechercher une mise à jour'
  return `
    <div class="update-tile">
      <p>Version installée <strong>${current}</strong>${published ? ` · version publiée <strong>${esc(published)}</strong>` : ''} (${APP_RELEASE}).</p>
      <p>${available
        ? 'Nouvelle version disponible : cliquez pour l\'installer et recharger l\'application.'
        : 'Cliquez pour interroger GitHub : si une version plus récente est publiée, elle s\'installe aussitôt.'} ${offline ? 'Vérification impossible hors ligne.' : ''}</p>
      <button type="button" class="btn${available ? ' btn--primary' : ' btn--secondary'}" data-action="check-update" ${busy ? 'disabled' : ''}>
        ${icon('refresh', 14)} ${label}
      </button>
    </div>
  `
}

function template() {
  return `
    <section class="view view--settings">
      <div class="settings-layout">
        ${renderSidebar()}
        <main class="settings-main" role="main">
          <header class="screen-head">
            <button type="button" class="settings-menu-btn" aria-label="Ouvrir le menu des réglages" aria-expanded="false" aria-controls="settings-sidebar">
              ${icon('menu', 22)}
            </button>
            <div class="screen-head-main">
              <span class="screen-eyebrow">Réglages &amp; Configuration</span>
              <h1 class="screen-title">Paramètres de l&rsquo;Application</h1>
              <p class="screen-sub">Apparence, synchronisation, export de données et informations techniques.</p>
            </div>
          </header>
          <div class="settings-content">
            ${renderAppearancePanel()}
            ${renderSyncPanel().replace('<div class="settings-panel"', '<div class="settings-panel" hidden')}
            ${renderDataPanel().replace('<div class="settings-panel"', '<div class="settings-panel" hidden')}
            ${renderExportPanel().replace('<div class="settings-panel"', '<div class="settings-panel" hidden')}
            ${renderBackupPanel().replace('<div class="settings-panel"', '<div class="settings-panel" hidden')}
            ${renderAboutPanel().replace('<div class="settings-panel"', '<div class="settings-panel" hidden')}
          </div>
        </main>
      </div>
    </section>
  `
}

/* Champs du formulaire de partage : identifiant DOM -> clé de `draft`. */
const DRAFT_FIELDS = {
  'setting-endpoint': 'endpoint',
  'setting-owner': 'owner',
  'setting-repo': 'repo',
  'setting-branch': 'branch',
  'setting-token': 'token',
}

function readDraft() {
  for (const [id, key] of Object.entries(DRAFT_FIELDS)) {
    const field = host?.querySelector(`#${id}`)
    if (field) draft[key] = field.value
  }
}

function watchDraft() {
  const form = host?.querySelector('#share-form')
  if (!form) return
  form.addEventListener('input', (event) => {
    const key = DRAFT_FIELDS[event.target?.id]
    if (key) draft[key] = event.target.value
  })
}

function currentConfig() {
  if (selectedProvider() === 'worker') return { provider: 'worker', endpoint: draft.endpoint }
  return {
    owner: draft.owner,
    repo: draft.repo,
    branch: draft.branch,
    token: draft.token,
  }
}

function incompleteMessage() {
  if (selectedProvider() === 'worker') {
    return 'Lien privé incomplet ou modifié. Collez la ligne entière du fichier worker\\LIEN-PRIVE.txt, sans guillemets ni espace : le clavier du téléphone peut ajouter une majuscule ou couper le texte.'
  }
  return 'Compte et dépôt GitHub nécessaires (par exemple akerm1 et achats-test). Sans jeton, le dépôt public reste lisible en lecture seule.'
}

async function handleTest() {
  readDraft()
  const config = normalizeConfig(currentConfig())
  if (!config) {
    setSyncMessage(incompleteMessage(), 'error')
    return
  }
  setSyncMessage('Connexion en cours…')
  const result = await testConnection(config)
  setSyncMessage(result.message, result.ok ? 'ok' : 'error')
}

async function handleTelegramNow() {
  const config = getConfig()
  if (config?.provider !== 'worker') {
    toast("Choisissez d'abord le partage « Lien privé ».", { type: 'error' })
    return
  }
  toast('Envoi de la sauvegarde à Telegram…', { type: 'info' })
  const result = await sendTelegramBackup(config)
  toast(result.message, { type: result.ok ? 'ok' : 'error' })
}

async function handleImport(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  let text = ''
  try {
    text = await file.text()
  } catch {
    toast('Impossible de lire ce fichier.', { type: 'error' })
    return
  }
  const parsed = parseBackup(text)
  if (!parsed.ok) {
    toast(parsed.message || 'Fichier invalide.', { type: 'error' })
    return
  }
  const mode = host.querySelector('[data-role="import-mode"]')?.value || 'merge'
  const billResult = importBills(parsed.bills, { mode })
  const expensesResult = parsed.expenses
    ? importExpenses(parsed.expenses, { mode })
    : { added: 0, updated: 0 }
  const cashflowResult = parsed.cashflow
    ? importCashFlow(parsed.cashflow, { mode })
    : { added: 0, updated: 0 }
  const details = [
    parsed.bills.length ? `${billResult.added + billResult.updated} facture(s)` : '',
    parsed.expenses ? `${expensesResult.added + expensesResult.updated} dépense(s)/investissement(s)/recette(s)` : '',
    parsed.cashflow ? `${cashflowResult.added + cashflowResult.updated} personne(s)/transfert(s)` : '',
  ].filter(Boolean)
  toast(`${details.join(' · ') || 'Rien à importer'}.`, { type: 'ok' })
}

async function handleCheckUpdate() {
  const { available, published } = getUpdateState()
  if (available) return installUpdate()

  setSyncMessage('Recherche d\'une mise à jour…')
  const result = await checkForUpdate()
  settingsView.update()

  if (result.offline) {
    setSyncMessage(result.error, 'error')
    return
  }
  if (result.available) {
    setSyncMessage(`Version ${result.published} en ligne — installation…`, 'ok')
    return installUpdate()
  }
  setSyncMessage(`Déjà à jour (version ${published || result.current}).`, 'ok')
  toast('Aucune mise à jour disponible.', { type: 'info' })
}

function switchSection(sectionId) {
  if (!host) return
  host.querySelectorAll('.settings-nav-item').forEach(btn => {
    const active = btn.dataset.section === sectionId
    btn.classList.toggle('is-active', active)
    btn.setAttribute('aria-selected', active)
  })
  host.querySelectorAll('.settings-panel').forEach(panel => {
    const active = panel.id === `panel-${sectionId}`
    panel.hidden = !active
    if (active) panel.removeAttribute('hidden')
  })
}

function bind() {
  // Theme buttons
  host.querySelectorAll('[data-theme-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      setPrefs({ theme: button.dataset.themeChoice })
      host.querySelectorAll('[data-theme-choice]').forEach((other) =>
        other.classList.toggle('is-active', other === button),
      )
    })
  })

  // Provider switch
  host.querySelectorAll('[data-provider-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      readDraft()
      draft.provider = button.dataset.providerChoice
      paint()
    })
  })

  // Share form submit
  host.querySelector('#share-form')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    readDraft()
    const config = normalizeConfig(currentConfig())
    if (!config) {
      setSyncMessage(incompleteMessage(), 'error')
      return
    }
    const provider = selectedProvider()
    draft = {}
    const state = await saveConfig(config)
    if (state.messageKind === 'error') return
    const label = provider === 'worker' ? 'lien privé' : 'dépôt GitHub'
    setSyncMessage(`Connecté au ${label}.`, 'ok')
    toast(`Partage connecté au ${label}.`, { type: 'ok' })
  })

  paintQuota()

  host.querySelector('[data-action="test-share"]')?.addEventListener('click', handleTest)
  host.querySelector('[data-action="telegram-now"]')?.addEventListener('click', handleTelegramNow)
  host.querySelector('[data-action="check-update"]')?.addEventListener('click', handleCheckUpdate)
  host.querySelector('[data-action="import-json"]')?.addEventListener('click', () =>
    host.querySelector('[data-role="import-file"]')?.click(),
  )
  host.querySelector('[data-role="import-file"]')?.addEventListener('change', handleImport)

  // Section navigation
  host.querySelectorAll('.settings-nav-item').forEach((button) => {
    button.addEventListener('click', () => {
      switchSection(button.dataset.section)
      closeMobileSidebar()
    })
  })

  // Mobile sidebar toggle
  const menuBtn = host.querySelector('.settings-menu-btn')
  const sidebar = host.querySelector('.settings-sidebar')
  if (menuBtn && sidebar) {
    menuBtn.addEventListener('click', () => {
      const isOpen = sidebar.classList.toggle('is-open')
      menuBtn.setAttribute('aria-expanded', isOpen)
      menuBtn.innerHTML = isOpen ? icon('x', 22) : icon('menu', 22)
    })
  }

  function closeMobileSidebar() {
    const openSidebar = host.querySelector('.settings-sidebar')
    const openMenuBtn = host.querySelector('.settings-menu-btn')
    if (openSidebar?.classList.contains('is-open')) {
      openSidebar.classList.remove('is-open')
      openMenuBtn?.setAttribute('aria-expanded', 'false')
      openMenuBtn.innerHTML = icon('menu', 22)
    }
  }

  // Close sidebar on backdrop click
  host.querySelector('.settings-main')?.addEventListener('click', (e) => {
    if (e.target === host.querySelector('.settings-main')) {
      closeMobileSidebar()
    }
  })

  /* Les autres boutons (`data-action`) — synchroniser, déconnecter,
     sauvegarde JSON, export, installation… — sont traités par la table
     globale `ACTIONS` (src/app/actions.js) : aucun écouteur ici. */

  watchDraft()
}

/** Met à jour la ligne d'état et le badge sans redessiner la vue entière. */
function paintStatus() {
  if (!host) return
  const { message, messageKind, status, statusLabel } = getState()
  const line = host.querySelector('[data-role="github-status"]')
  if (line) {
    line.textContent = message || ''
    line.className = `form-message${messageKind ? ` is-${messageKind}` : ''}`
  }
  const badge = host.querySelector('[data-role="github-state"]')
  if (badge) {
    badge.className = `status-badge ${STATUS_CLASS[status] || ''}`
    badge.textContent = statusLabel
  }
  // Update sync panel connection status
  const config = getConfig()
  const { readOnly } = getState()
  const connectionEl = host.querySelector('#panel-sync .card-header p')
  if (connectionEl) {
    const selected = selectedProvider(config)
    const description = selected === 'worker'
      ? 'Les factures, les dépenses et la caisse sont enregistrées dans votre <strong>lien privé</strong> : les mêmes données s\'affichent sur tous vos appareils, au rafraîchissement de la page ou d\'un clic sur « Synchroniser ».'
      : 'Les factures, les dépenses et la caisse sont enregistrées dans le fichier <code>products.json</code> d\'un <strong>dépôt GitHub</strong> : les mêmes données s\'affichent sur tous vos appareils, au rafraîchissement de la page ou d\'un clic sur « Synchroniser ».'
    const connection = config?.provider === 'worker'
      ? 'Connecté à votre lien privé.'
      : config?.owner
        ? `Connecté au dépôt <strong>${esc(config.owner)}/${esc(config.repo)}</strong>${readOnly ? ' — lecture seule, ajoutez un jeton pour publier.' : ' — lecture et écriture.'}`
        : 'Aucun partage connecté : tout reste sur cet appareil.'
    connectionEl.innerHTML = `${description} ${connection}`
  }
  // Update status grid
  const statusBadges = host.querySelectorAll('#panel-sync .status-badge')
  statusBadges.forEach((badge, i) => {
    if (i === 0) {
      badge.className = `status-badge ${STATUS_CLASS[status] || ''}`
      badge.textContent = statusLabel
    }
  })
}

/** Ce qui, hors message, impose un vrai redessin de la vue. */
function dataSignature() {
  const state = getState()
  const update = getUpdateState()
  return JSON.stringify([
    state.loaded,
    state.status,
    state.lastSyncAt,
    state.bills.length,
    getExpenses().expenses.length,
    state.isConfigured,
    update.published,
    update.available,
    update.checking,
    state.provider,
    state.config?.owner || '',
    state.config?.repo || '',
    state.config?.branch || '',
    state.config?.endpoint || '',
    state.storageProblem || '',
    state.usage?.bytes || 0,
    state.usage?.photos || 0,
    JSON.stringify(getAutoExport()),
    isDue(getAutoExport()),
  ])
}

function paint() {
  host.innerHTML = isLoaded() ? template() : loadingBlock()
  if (host.querySelector('#share-form')) readDraft()
  signature = dataSignature()
  bind()
}

async function paintQuota() {
  const node = host?.querySelector('[data-role="storage-quota"]')
  if (!node) return
  if (!navigator.storage?.estimate) {
    node.remove()
    return
  }
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate()
    const persisted = await isPersisted()
    if (!quota) {
      node.remove()
      return
    }
    const share = Math.max(0, Math.round((usage / quota) * 100))
    node.textContent =
      `Espace accordé par le navigateur : ${readableBytes(quota)} · utilisé ${readableBytes(usage)} (${share} %).` +
      (persisted ? ' Le navigateur s\'est engagé à conserver ces données.' : '')
  } catch {
    node.remove()
  }
}

export const settingsView = {
  id: 'settings',
  route: 'reglages',
  label: 'Réglages',
  icon: 'sliders',
  mount(element) {
    host = element
    signature = null
    paint()
    if (!defaults) {
      fetchDefaultConfig()
        .then((value) => {
          defaults = value
          if (value && host && !getConfig()?.owner && !draft.owner) paint()
        })
        .catch(() => {})
    }
  },
  update() {
    if (!host) return
    paintStatus()
    if (dataSignature() === signature) return
    if (deferWhileEditing(host, paint)) return
    paint()
  },
  repaint() {
    if (host) paint()
  },
}