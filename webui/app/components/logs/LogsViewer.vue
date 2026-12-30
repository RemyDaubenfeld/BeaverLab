<template>
  <!-- Logs d'une source (Ollama, système, fournisseur ajouté) : en-tête, filtres, lignes reçues en direct (SSE).
       La page monte un composant par source (:key) : changer d'onglet repart de zéro (lignes, filtres, connexion) -->
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="mb-3 flex items-center justify-between">
      <div class="flex items-center gap-3">
        <h1 class="font-display text-lg font-semibold text-bc-text-primary">Logs {{ source.label }}</h1>
        <span
          class="flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 font-mono text-xs font-medium"
          :class="statusClasses"
        >
          <span class="size-1.5 rounded-full" :class="statusDotClasses" />
          {{ statusLabel }}
        </span>
        <span v-if="transport" class="text-xs text-bc-text-secondary">
          source : <span class="font-mono font-medium text-bc-text-secondary">{{ sourceLabel }}</span>
        </span>
      </div>

      <div class="flex items-center gap-3">
        <label class="flex items-center gap-1.5 text-xs text-bc-text-secondary">
          <input v-model="autoScroll" type="checkbox" class="rounded border-bc-border bg-bc-surface-alt accent-bc-orange" />
          Défilement auto
        </label>
        <button
          @click="downloadLogs"
          :disabled="!lines.length"
          :title="isFiltered ? `Télécharge les ${visibleLines.length} lignes affichées (filtres appliqués)` : 'Télécharge toutes les lignes reçues'"
          class="rounded-md border-2 border-bc-border-strong bg-bc-surface px-3 py-1.5 text-sm text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Télécharger
        </button>
        <button
          @click="clearLogs"
          class="rounded-md border-2 border-bc-border-strong bg-bc-surface px-3 py-1.5 text-sm text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer"
        >
          Effacer
        </button>
        <button
          v-if="status !== 'closed'"
          @click="stopLogs"
          class="rounded-md border-2 border-bc-border-strong bg-bc-surface px-3 py-1.5 text-sm text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer"
        >
          Arrêter
        </button>
        <button
          v-else
          @click="restartLogs"
          class="rounded-md border-2 border-bc-border-strong bg-bc-orange px-3 py-1.5 text-sm text-bc-ink shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-orange-dark active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer"
        >
          Redémarrer
        </button>
      </div>
    </div>

    <LogsFilters
      v-model:query="query"
      class="mb-3"
      :kind="source.kind"
      :categories="categories"
      :counts="counts"
      :shown-categories="shownCategories"
      :shown-levels="shownLevels"
      :visible-count="visibleLines.length"
      :total-count="lines.length"
      :is-filtered="isFiltered"
      @reset="resetFilters"
    />

    <p v-if="errorMessage" class="mb-3 rounded border border-bc-danger-dark bg-bc-danger-tint px-3 py-2 text-sm text-bc-danger">
      {{ errorMessage }}
    </p>

    <div
      ref="logContainer"
      class="flex-1 overflow-y-auto rounded border border-bc-border bg-bc-ink p-3 font-mono text-xs"
      @scroll="onScroll"
    >
      <p v-if="lines.length === 0 && !errorMessage" class="text-bc-text-secondary">Chargement des logs…</p>
      <p v-else-if="visibleLines.length === 0" class="text-bc-text-secondary">Aucune ligne ne correspond aux filtres.</p>
      <div
        v-for="line in visibleLines"
        :key="line.id"
        class="whitespace-pre-wrap break-all"
        :class="lineClass(line)"
      >
        <!-- recherche : le texte trouvé est surligné -->
        <template v-for="(part, i) in highlight(line.raw)" :key="i"><mark v-if="part.match" class="bg-bc-orange text-bc-ink rounded-sm">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, shallowRef, reactive, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { CATEGORIES_BY_KIND, OTHER_CATEGORIES, LEVELS, parseLine } from '~/utils/logLines'

const props = defineProps({
  source: { type: Object, required: true }, // { id, label, kind } (GET /api/log-sources)
})


// Garde les N dernières lignes : sur cette machine, ~80 % des lignes sont des requêtes HTTP (le polling
// de la WebUI toutes les 2 s), 2000 lignes ne couvraient que quelques minutes
const MAX_LINES = 5000

// --- État ------------------------------------------------------------------------------------
const categories = computed(() => CATEGORIES_BY_KIND[props.source.kind] ?? OTHER_CATEGORIES)
const defaultCategories = () => categories.value.filter((c) => !c.hidden).map((c) => c.id)

const lines = shallowRef([]) // remplacé en entier à chaque paquet (flushLines), jamais modifié sur place
const status = ref('connecting') // connecting | connected | reconnecting | error | closed
const transport = ref('') // d'où le serveur lit les logs : docker, journalctl… (événement « source » du flux)
const errorMessage = ref('')
const autoScroll = ref(true)
const logContainer = ref(null)

const shownCategories = reactive(new Set(defaultCategories()))
const shownLevels = reactive(new Set(['error', 'warn', 'info', 'debug']))
const query = ref('')

function resetFilters() {
  shownCategories.clear()
  defaultCategories().forEach((c) => shownCategories.add(c))
  shownLevels.clear()
  LEVELS.forEach((l) => shownLevels.add(l.id))
  query.value = ''
}

const isFiltered = computed(() =>
  shownCategories.size < categories.value.length || shownLevels.size < LEVELS.length || !!query.value.trim()
)

const visibleLines = computed(() => {
  const q = query.value.trim().toLowerCase()
  return lines.value.filter((l) =>
    shownCategories.has(l.category)
    && shownLevels.has(l.level)
    && (!q || l.raw.toLowerCase().includes(q))
  )
})

// compteurs affichés sur les boutons de filtre (sur toutes les lignes reçues)
const counts = computed(() => {
  const category = Object.fromEntries(categories.value.map((c) => [c.id, 0]))
  const level = { error: 0, warn: 0, info: 0, debug: 0 }
  for (const l of lines.value) {
    if (l.category in category) category[l.category]++
    level[l.level]++
  }
  return { category, level }
})

function lineClass(line) {
  if (line.level === 'error') return 'text-bc-danger'
  if (line.level === 'warn') return 'text-bc-warning'
  if (line.category === 'ollama' || line.category === 'router') return 'text-bc-green'
  // http atténué (polling de la WebUI, rarement utile) mais au-dessus du seuil AA : ≈ 4,9:1 sur bc-ink, contre 3,3:1 en muted
  return line.category === 'http' ? 'text-bc-text-secondary/80' : 'text-bc-text-secondary'
}

// découpe une ligne en morceaux surlignés / non surlignés selon la recherche
function highlight(text) {
  const q = query.value.trim()
  if (!q) return [{ text, match: false }]
  const parts = []
  const lower = text.toLowerCase()
  const needle = q.toLowerCase()
  let pos = 0
  let idx
  while ((idx = lower.indexOf(needle, pos)) !== -1) {
    if (idx > pos) parts.push({ text: text.slice(pos, idx), match: false })
    parts.push({ text: text.slice(idx, idx + needle.length), match: true })
    pos = idx + needle.length
  }
  if (pos < text.length) parts.push({ text: text.slice(pos), match: false })
  return parts
}

// --- En-tête de statut ---------------------------------------------------------------------
const statusLabel = computed(() => ({
  connecting: 'Connexion…',
  connected: 'En direct',
  reconnecting: 'Reconnexion…',
  error: 'Erreur',
  closed: 'Déconnecté',
}[status.value]))

const statusClasses = computed(() => ({
  connecting: 'bg-bc-warning-tint text-bc-warning border-bc-warning-dark',
  connected: 'bg-bc-green-tint text-bc-green border-bc-green-dark',
  reconnecting: 'bg-bc-warning-tint text-bc-warning border-bc-warning-dark',
  error: 'bg-bc-danger-tint text-bc-danger border-bc-danger-dark',
  closed: 'bg-bc-surface-alt text-bc-text-secondary border-bc-border',
}[status.value]))

const statusDotClasses = computed(() => ({
  connecting: 'bg-bc-warning',
  connected: 'bg-bc-green',
  reconnecting: 'bg-bc-warning',
  error: 'bg-bc-danger',
  closed: 'bg-bc-text-muted',
}[status.value]))

const sourceLabel = computed(() => ({
  docker: 'Docker',
  journalctl: 'systemd (journalctl)',
  eventlog: 'Observateur d\'événements',
  oslog: 'journal unifié (log)',
  file: 'fichier de logs',
}[transport.value] || transport.value))

// --- Défilement --------------------------------------------------------------------------------
function onScroll() {
  const el = logContainer.value
  if (!el) return
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 20
  autoScroll.value = atBottom
}

function scrollToBottom() {
  if (!autoScroll.value) return
  nextTick(() => {
    const el = logContainer.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function clearLogs() {
  pending = []
  lines.value = []
}

// --- Réception par paquets ---------------------------------------------------------------------
// À l'ouverture, l'historique arrive d'un coup (des milliers de lignes) : redessiner la page à chaque ligne
// la figeait plus de 10 s. Les lignes reçues attendent donc au plus FLUSH_MS et s'affichent ensemble.
const FLUSH_MS = 100
let pending = []
let flushTimer = null

function addLine(line) {
  pending.push(line)
  flushTimer ??= setTimeout(flushLines, FLUSH_MS)
}

function flushLines() {
  clearTimeout(flushTimer)
  flushTimer = null
  if (!pending.length) return
  lines.value = [...lines.value, ...pending].slice(-MAX_LINES)
  pending = []
  scrollToBottom()
}

// --- Téléchargement : les lignes affichées (filtres appliqués), en texte brut ----------------
function downloadLogs() {
  const text = visibleLines.value.map((l) => l.raw).join('\n') + '\n'
  const blob = new Blob([text], { type: 'text/plain' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${props.source.id}-logs-${new Date().toISOString().replace(/[:.]/g, '-')}${isFiltered.value ? '-filtre' : ''}.log`
  a.click()
  URL.revokeObjectURL(url)
}

// --- Flux SSE + reconnexion automatique --------------------------------------------------------
// Si le flux se coupe (Ollama ou le serveur WebUI redémarré, veille…), on se reconnecte tout seul avec
// un délai croissant (2 s, 4 s, 8 s… plafonné à 30 s), sauf après un « Arrêter » volontaire.
let es = null
let reconnectTimer = null
let reconnectDelay = 2000
let stoppedByUser = false

function stopLogs() {
  stoppedByUser = true
  clearTimeout(reconnectTimer)
  es?.close()
  es = null
  flushLines()
  status.value = 'closed'
}

function restartLogs() {
  stoppedByUser = false
  reconnectDelay = 2000
  connect()
}

function scheduleReconnect() {
  if (stoppedByUser) return
  status.value = 'reconnecting'
  clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(connect, reconnectDelay)
  reconnectDelay = Math.min(reconnectDelay * 2, 30_000)
}

function connect() {
  es?.close()
  errorMessage.value = ''
  if (status.value !== 'reconnecting') status.value = 'connecting'
  const kind = props.source.kind
  es = new EventSource(`/api/logs?source=${encodeURIComponent(props.source.id)}`)

  es.addEventListener('source', (e) => {
    transport.value = JSON.parse(e.data)
    status.value = 'connected'
    reconnectDelay = 2000
  })

  es.onmessage = (e) => {
    status.value = 'connected'
    addLine(parseLine(JSON.parse(e.data), kind))
  }

  // erreur envoyée par le serveur (logs introuvables) : pas de reconnexion, le message l'explique
  es.addEventListener('error', (e) => {
    if (e.data) {
      try {
        errorMessage.value = JSON.parse(e.data)
      } catch {
        errorMessage.value = e.data
      }
      stoppedByUser = true
      es?.close()
      status.value = 'error'
    }
  })

  // coupure du flux : reconnexion automatique
  es.onerror = () => {
    if (errorMessage.value) return
    es?.close()
    scheduleReconnect()
  }
}

onMounted(connect)
onUnmounted(() => {
  stoppedByUser = true
  clearTimeout(reconnectTimer)
  clearTimeout(flushTimer)
  es?.close()
})
</script>
