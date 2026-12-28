<template>
  <div>
    <div v-if="modelList" class="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3 text-sm text-bc-text-secondary">
      <span class="text-xs text-bc-text-secondary whitespace-nowrap font-mono">
        <template v-if="isFiltered">
          {{ filteredRows.length }} sur {{ rows.length }} modèles
        </template>
        <template v-else>
          {{ rows.length }} modèle{{ rows.length > 1 ? 's' : '' }}
        </template>
      </span>
      <label class="flex items-center gap-1.5">
        <span class="text-xs uppercase tracking-wide text-bc-text-secondary">Fournisseur :</span>
        <select
          v-model="providerFilter"
          class="px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-xs text-bc-text-primary focus:outline-none focus:border-bc-orange"
        >
          <option value="all">Tous</option>
          <option v-for="p in providerOptions" :key="p.id" :value="p.id">
            {{ p.name }}{{ p.id === globalProvider ? ' (global)' : '' }}
          </option>
        </select>
      </label>
      <span class="text-xs uppercase tracking-wide text-bc-text-secondary">Filtrer par capacité :</span>
      <label
        v-for="cap in capabilityColumns"
        :key="cap"
        class="flex items-center gap-1.5 cursor-pointer select-none"
      >
        <input
          type="checkbox"
          :value="cap"
          v-model="selectedCapabilities"
          class="accent-bc-orange"
        />
        {{ capabilityLabels[cap] }}
      </label>
      <input
        v-model="nameQuery"
        type="search"
        placeholder="Filtrer par nom (ex: qwen coder)…"
        title="Tous les mots doivent apparaître dans le nom ou la famille du modèle, dans n'importe quel ordre — Échap pour effacer"
        @keydown.esc="nameQuery = ''"
        class="w-72 px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-xs text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange"
      />
      <button
        v-if="isFiltered"
        @click="selectedCapabilities = []; nameQuery = ''; providerFilter = 'all'"
        class="text-xs text-bc-text-secondary hover:text-bc-text-primary underline"
      >
        Réinitialiser
      </button>
    </div>

    <p v-for="e in providerErrors" :key="e" class="mb-2 text-xs text-bc-warning">{{ e }}</p>
    <p v-if="deleteError" class="mb-2 text-xs text-bc-danger">{{ deleteError }}</p>

    <div class="max-h-[80vh] overflow-auto rounded-bc border-2 border-bc-border-strong bg-bc-surface shadow-bc-hard">
      <table v-if="modelList" class="w-full text-sm text-bc-text-primary border-collapse">
        <thead class="sticky top-0 bg-bc-surface z-10">
          <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
            <th class="py-2 pr-2 pl-3 font-medium">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('name')">
                Nom <span class="font-mono" :class="sortKey === 'name' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('name') }}</span>
              </button>
            </th>
            <th class="py-2 px-2 font-medium">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('provider')">
                Fournisseur <span class="font-mono" :class="sortKey === 'provider' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('provider') }}</span>
              </button>
            </th>
            <th class="py-2 px-2 font-medium">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('size')">
                Taille <span class="font-mono" :class="sortKey === 'size' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('size') }}</span>
              </button>
            </th>
            <th class="py-2 px-2 font-medium" title="Mémoire estimée pour charger le modèle dans Ollama (poids + KV cache + surcoût), comparée à la VRAM utilisable — pas d'estimation pour les autres moteurs (n-cpu-moe change tout)">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('vram')">
                VRAM <span class="font-mono" :class="sortKey === 'vram' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('vram') }}</span>
              </button>
            </th>
            <th class="py-2 px-2 font-medium">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('params')">
                Paramètres <span class="font-mono" :class="sortKey === 'params' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('params') }}</span>
              </button>
            </th>
            <th class="py-2 px-2 font-medium" title="Quantification">Quant.</th>
            <th class="py-2 px-2 font-medium" title="Ollama : contexte maximal du modèle — llama.cpp : ctx-size du preset (celui de toutes ses requêtes)">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('context')">
                Contexte <span class="font-mono" :class="sortKey === 'context' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('context') }}</span>
              </button>
            </th>
            <th class="py-2 px-2 font-medium" title="Taille des vecteurs internes du modèle (embedding_length)">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('embedding')">
                Emb. <span class="font-mono" :class="sortKey === 'embedding' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('embedding') }}</span>
              </button>
            </th>
            <th class="py-2 px-2 font-medium">
              <button class="inline-flex items-center gap-1 uppercase tracking-wide hover:text-bc-text-primary cursor-pointer" @click="toggleSort('score')">
                Benchmark <span class="font-mono" :class="sortKey === 'score' ? 'text-bc-orange' : 'text-bc-text-muted'">{{ sortIndicator('score') }}</span>
              </button>
            </th>
            <th
              v-for="cap in capabilityColumns"
              :key="cap"
              class="py-2 px-1 font-medium text-center"
              :title="cap"
            >
              {{ capabilityLabels[cap] }}
            </th>
            <th class="py-2 pl-1 pr-2 font-medium text-right"></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in filteredRows"
            :key="row.key"
            class="border-b border-bc-border bg-bc-surface-alt hover:bg-bc-surface"
            :class="row.kind === 'ollama' ? 'cursor-pointer' : ''"
            :title="rowTitle(row)"
            @click="openDetails(row)"
          >
            <td class="py-2 pr-2 pl-3 text-bc-text-primary font-mono max-w-56">
              <span class="block truncate" :title="row.name">{{ row.display }}</span>
              <span v-if="row.local?.parts > 1" class="block font-sans text-[11px] text-bc-text-secondary">{{ row.local.file }} · {{ row.local.parts }} parties</span>
              <span v-else-if="row.local" class="block font-sans text-[11px] text-bc-text-secondary truncate">{{ row.local.file }}</span>
              <span v-if="row.kind === 'local' && !row.inServer" class="block font-sans text-[11px] text-bc-warning" title="llama-server ne lit models.ini qu'au démarrage : bouton de redémarrage dans Paramétrage, onglet du fournisseur">
                {{ row.preset ? 'redémarrer llama-server pour l\'utiliser' : 'création du preset…' }}
              </span>
            </td>
            <td class="py-2 px-2 whitespace-nowrap">
              <span class="rounded-bc border border-bc-border px-1.5 text-[11px] text-bc-text-secondary" :title="providerTitle(row)">{{ row.providerName }}</span>
            </td>
            <td class="py-2 px-2 text-bc-text-secondary font-mono whitespace-nowrap">{{ formatSize(row.size) }}</td>
            <td class="py-2 px-2 whitespace-nowrap">
              <VramFitBadge
                :estimate="row.estimate"
                :details="memoryDetails(row.estimate)"
              />
            </td>
            <td class="py-2 px-2 text-bc-text-secondary font-mono whitespace-nowrap">
              {{ row.params ?? '—' }}
              <span v-if="row.local?.expert_count" class="ml-1 rounded-bc border border-bc-border px-1 font-sans text-[10px]" title="experts utilisés par token / experts au total">MoE {{ row.local.expert_used_count ?? '?' }}/{{ row.local.expert_count }}</span>
            </td>
            <td class="py-2 px-2 text-bc-text-secondary font-mono">{{ row.quant ?? '—' }}</td>
            <td class="py-2 px-2 text-bc-text-secondary font-mono">{{ formatContext(row.context) }}</td>
            <td class="py-2 px-2 text-bc-text-secondary font-mono">{{ row.embedding ?? '—' }}</td>
            <td class="py-2 px-2 font-mono">
              <span
                v-if="scores[row.name]"
                :class="scoreColorClass(scores[row.name].avg_score)"
                :title="`${scores[row.name].total_tests} test${scores[row.name].total_tests > 1 ? 's' : ''} · ${scores[row.name].avg_tokens_per_sec} tok/s`"
              >
                {{ scores[row.name].avg_score.toFixed(1) }}/5
              </span>
              <span v-else class="text-bc-text-muted">—</span>
            </td>

            <td
              v-for="cap in capabilityColumns"
              :key="cap"
              class="py-2 px-1 text-center"
            >
              <svg
                v-if="row.capabilities?.includes(cap)"
                class="w-4 h-4 mx-auto text-bc-green"
                fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
              </svg>
              <svg
                v-else
                class="w-4 h-4 mx-auto text-bc-text-muted"
                fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </td>

            <td class="py-2 pl-1 pr-2 text-right">
              <!-- Ollama : le modèle ; GGUF local : ses fichiers et son preset. Un preset qui lit un modèle d'Ollama
                   se supprime avec lui, un modèle d'un serveur compatible OpenAI ne se supprime pas d'ici -->
              <button
                v-if="row.kind === 'ollama'"
                class="px-1"
                title="Supprimer le modèle d'Ollama"
                @click.stop="$emit('delete-model', row.name)"
              >
                <TrashIcon class="w-4 h-4 cursor-pointer text-bc-danger" />
              </button>
              <button
                v-else-if="row.kind === 'local'"
                class="px-1"
                title="Supprimer le fichier GGUF du disque (toutes ses parties) et son preset"
                @click.stop="deleteLocal(row)"
              >
                <TrashIcon class="w-4 h-4 cursor-pointer text-bc-danger" />
              </button>
            </td>
          </tr>
          <tr v-if="filteredRows.length === 0">
            <td :colspan="10 + capabilityColumns.length" class="py-6 text-center text-bc-text-secondary">
              Aucun modèle ne correspond aux filtres.
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-if="!modelList" class="text-bc-text-secondary">Chargement des modèles…</p>

    <!-- :key → changer de modèle recrée la fiche (nouvelle requête /api/model/show, onglets réinitialisés) -->
    <ModelDetailsModal
      v-if="detailsModel"
      :key="detailsModel"
      :name="detailsModel"
      :initial-tab="detailsNotice ? 'parameters' : 'overview'"
      :notice="detailsNotice"
      @close="detailsModel = null; detailsNotice = ''"
      @open-model="(n, notice) => { detailsModel = n; detailsNotice = notice }"
    />
  </div>
</template>

<script setup>
import { TrashIcon } from '@heroicons/vue/24/solid'
defineEmits(['delete-model'])

// Liste unique de l'onglet Modèles (22/12) : une ligne = un modèle CHEZ UN FOURNISSEUR, avec sa propre note.
//  - Ollama : /api/model (rafraîchi toutes les 2 s par useModels) — fiche du modèle au clic ;
//  - fournisseurs ajoutés : /api/model/providers (relu toutes les 10 s). Un preset llama.cpp qui lit le fichier
//    d'un modèle d'Ollama reprend ses informations (taille, paramètres, quantification) ; un GGUF posé à la main
//    dans ~/.llamacpp/models a celles de son en-tête (`local`) ; un serveur compatible OpenAI n'en donne presque pas.
// Le même fichier peut donc apparaître deux fois (Ollama et llama.cpp) : deux moteurs, deux notes, deux vitesses.

const { modelList } = useModels()

// modèle dont la fiche détaillée est ouverte (clic sur une ligne d'Ollama)
const detailsModel = ref(null)
const detailsNotice = ref('')
const { scoreColorClass } = useBenchmarkFormat()

// notes du comparatif de benchmark (leaderboard.json), indexées par nom de résultat (« llama.cpp/<preset> »…)
const { data: comparison } = useFetch('/api/benchmark/comparison', { default: () => [] })
const scores = computed(() =>
  Object.fromEntries((comparison.value ?? []).map((entry) => [entry.model, entry]))
)

function openDetails(row) {
  if (row.kind !== 'ollama') return
  detailsModel.value = row.name
  detailsNotice.value = ''
}

const { data: providerData, status: providerStatus, refresh: refreshProviders } = useFetch('/api/model/providers', {
  default: () => ({ global: 'ollama', groups: [] }),
})
let timer = null
onMounted(() => { timer = setInterval(refreshProviders, 10000) })
onBeforeUnmount(() => clearInterval(timer))

const globalProvider = computed(() => providerData.value?.global ?? 'ollama')
const providerOptions = computed(() => [
  { id: 'ollama', name: 'Ollama' },
  ...(providerData.value?.groups ?? []).map((g) => ({ id: g.provider, name: g.provider_name })),
])
const providerErrors = computed(() =>
  (providerData.value?.groups ?? []).filter((g) => g.error).map((g) => `${g.provider_name} : ${g.error}`))

// filtre par fournisseur : le fournisseur global au départ (gardé d'une visite à l'autre de la page)
const providerFilter = useState('models-provider-filter', () => null)
watch([globalProvider, providerStatus], ([id, status]) => {
  if (providerFilter.value === null && status === 'success') providerFilter.value = id
}, { immediate: true })

const ollamaByName = computed(() => Object.fromEntries((modelList.value ?? []).map((m) => [m.name, m])))

const rows = computed(() => {
  const out = (modelList.value ?? []).map((m) => ({
    key: `ollama:${m.name}`, kind: 'ollama', provider: 'ollama', providerName: 'Ollama',
    name: m.name, display: m.name, size: m.size, estimate: m.memory_estimate,
    params: m.details?.parameter_size, quant: m.details?.quantization_level, context: m.details?.context_length,
    embedding: m.details?.embedding_length, family: m.details?.family, capabilities: m.capabilities,
  }))
  for (const g of providerData.value?.groups ?? []) {
    for (const pm of g.models) {
      const twin = pm.ollama_model ? ollamaByName.value[pm.ollama_model] : null
      const local = pm.local
      out.push({
        key: `${g.provider}:${pm.name}`, kind: local ? 'local' : g.type, provider: g.provider, providerName: g.provider_name,
        name: pm.name, display: pm.preset ?? local?.file, preset: pm.preset, twin: pm.ollama_model, local, inServer: pm.in_server,
        size: twin?.size ?? local?.size ?? null, estimate: null,
        params: twin?.details?.parameter_size ?? local?.size_label ?? null,
        quant: twin?.details?.quantization_level ?? local?.quantization ?? null,
        context: pm.context ?? local?.context_length ?? null,
        embedding: twin?.details?.embedding_length ?? null,
        family: twin?.details?.family ?? local?.architecture ?? '', capabilities: pm.capabilities,
      })
    }
  }
  return out
})

function rowTitle(row) {
  if (row.kind === 'ollama') return 'Cliquer pour voir la fiche du modèle'
  if (row.twin) return `Preset de ${row.providerName} qui lit le fichier du modèle d'Ollama ${row.twin}`
  if (row.local) return `GGUF du dossier ${providerData.value?.groups?.find((g) => g.provider === row.provider)?.folder ?? '/models'}`
  return ''
}

function providerTitle(row) {
  return row.provider === globalProvider.value ? 'Fournisseur global (utilisé par le chat et le benchmark)' : ''
}

// suppression d'un GGUF posé à la main : ses fichiers (toutes les parties) et son preset
const deleteError = ref('')
async function deleteLocal(row) {
  const l = row.local
  const parts = l.parts > 1 ? ` (${l.parts} fichiers)` : ''
  if (!confirm(`Supprimer « ${l.file} »${parts} du disque (${formatSize(l.size)}) et son preset ${row.preset ?? ''} ?\nLes fichiers ne pourront pas être récupérés.`)) return
  deleteError.value = ''
  try {
    await $fetch('/api/model/local', { method: 'DELETE', body: { provider: row.provider, file: l.file } })
    await refreshProviders()
  } catch (e) {
    deleteError.value = e.data?.statusMessage ?? 'Erreur lors de la suppression'
  }
}

// capacités qu'on veut afficher en colonnes, avec un label court (icône/lettre)
const capabilityLabels = {
  completion: 'Comp.',
  tools: 'Tools',
  thinking: 'Think',
  vision: 'Vision',
  embedding: 'Embed',
  insert: 'Insert',
}
const capabilityColumns = Object.keys(capabilityLabels)

// capacités cochées dans le filtre — un modèle est affiché s'il possède AU MOINS UNE des capacités sélectionnées
const selectedCapabilities = ref([])

// tri par colonne : un clic trie la colonne (croissant), un deuxième inverse, un troisième revient à l'ordre d'Ollama
const sortKey = ref(null)
const sortDir = ref('asc')

const sortValues = {
  name: (r) => r.display?.toLowerCase(),
  provider: (r) => r.providerName.toLowerCase(),
  size: (r) => r.size,
  vram: (r) => r.estimate?.total_bytes,
  params: (r) => parseParameterSize(r.params),
  context: (r) => r.context,
  embedding: (r) => r.embedding,
  score: (r) => scores.value[r.name]?.avg_score,
}

function toggleSort(key) {
  if (sortKey.value !== key) {
    sortKey.value = key
    sortDir.value = 'asc'
  } else if (sortDir.value === 'asc') {
    sortDir.value = 'desc'
  } else {
    sortKey.value = null
  }
}

function sortIndicator(key) {
  if (sortKey.value !== key) return '↕'
  return sortDir.value === 'asc' ? '↑' : '↓'
}

// "3.1B" → 3.1e9, "475.29M" → 4.7529e8
function parseParameterSize(value) {
  const match = /^([\d.]+)\s*([KMBT]?)$/i.exec(value?.trim() ?? '')
  if (!match) return null
  const units = { '': 1, K: 1e3, M: 1e6, B: 1e9, T: 1e12 }
  return parseFloat(match[1]) * units[match[2].toUpperCase()]
}

// filtre par nom : chaque mot tapé doit apparaître dans le nom ou la famille du modèle, dans
// n'importe quel ordre (« qwen coder » trouve « qwen3-coder-next:latest »)
const nameQuery = ref('')
const queryWords = computed(() => nameQuery.value.toLowerCase().split(/\s+/).filter(Boolean))
const isFiltered = computed(() =>
  selectedCapabilities.value.length > 0 || queryWords.value.length > 0 || (providerFilter.value ?? 'all') !== 'all')

function matchesName(row) {
  const haystack = `${row.display} ${row.name} ${row.twin ?? ''} ${row.family ?? ''}`.toLowerCase()
  return queryWords.value.every((word) => haystack.includes(word))
}

const filteredRows = computed(() => {
  const provider = providerFilter.value ?? 'all'
  let list = rows.value.filter((row) =>
    (provider === 'all' || row.provider === provider)
    && matchesName(row)
    && (selectedCapabilities.value.length === 0
      || selectedCapabilities.value.some((cap) => row.capabilities?.includes(cap)))
  )

  if (sortKey.value) {
    const getValue = sortValues[sortKey.value]
    const dir = sortDir.value === 'asc' ? 1 : -1
    list = [...list].sort((a, b) => {
      const va = getValue(a)
      const vb = getValue(b)
      // valeurs manquantes toujours en bas, quel que soit le sens
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      if (typeof va === 'string') return va.localeCompare(vb) * dir
      return (va - vb) * dir
    })
  }
  return list
})

function formatSize(bytes) {
  if (bytes == null) return '—'
  const go = bytes / 1024 ** 3
  return `${go.toFixed(1)} Go`
}

// lignes de détail de l'info-bulle VRAM
function memoryDetails(estimate) {
  if (!estimate) return []
  const go = (b) => `${(b / 1024 ** 3).toFixed(1)} Go`
  return [
    `Poids : ${go(estimate.weights_bytes)}`,
    estimate.kv_cache_bytes != null
      ? `KV cache (${formatContext(estimate.num_ctx)} tokens, ${estimate.kv_cache_type ?? 'f16'}) : ${go(estimate.kv_cache_bytes)}`
      : 'KV cache : non estimable pour cette architecture',
    `Marge buffers (5 %) : ${go(estimate.overhead_bytes)}`,
  ]
}

function formatContext(tokens) {
  if (tokens == null) return '—'
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : tokens
}
</script>
