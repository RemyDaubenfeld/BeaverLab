<template>
  <div>
    <!-- Historique des runs -->
    <section>
      <div class="mb-2 flex min-h-8 flex-wrap items-center gap-3">
        <h2 class="font-display text-sm font-semibold uppercase tracking-wide text-bc-text-secondary">Runs enregistrés</h2>
        <template v-if="runs.length">
          <label class="flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
            <input
              type="checkbox"
              class="accent-bc-orange"
              :checked="allSelected"
              :indeterminate.prop="selected.size > 0 && !allSelected"
              @change="toggleAll"
            />
            Tout sélectionner
          </label>
          <template v-if="selected.size">
            <span class="text-xs text-bc-text-secondary">{{ selected.size }} sélectionné{{ selected.size > 1 ? 's' : '' }}</span>
            <button
              @click="removeSelected"
              :disabled="bulkDeleting"
              class="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded-bc border-2 border-bc-border-strong bg-bc-danger text-xs font-semibold text-bc-paper shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
            >
              <TrashIcon class="w-4 h-4" />
              {{ bulkDeleting ? `Suppression… (${bulkDone}/${bulkTotal})` : `Supprimer la sélection (${selected.size})` }}
            </button>
          </template>
        </template>
      </div>

      <p v-if="loadingRuns" class="text-sm text-bc-text-secondary">Chargement…</p>
      <p v-else-if="runsError" class="text-sm text-bc-danger">{{ runsError }}</p>
      <p v-else-if="runs.length === 0" class="text-sm text-bc-text-secondary">Aucun run enregistré pour l'instant — lance un benchmark depuis l'onglet Tests.</p>

      <div v-else class="max-h-[75vh] overflow-y-auto rounded-bc border-2 border-bc-border-strong bg-bc-surface shadow-bc-hard divide-y divide-bc-border">
        <div
          v-for="run in runs"
          :key="run.id"
          class="flex items-center justify-between gap-3 px-3 py-2 text-sm"
          :class="selected.has(run.id) ? 'bg-bc-orange-tint' : ''"
        >
          <!-- la case et le texte forment un seul label : cliquer n'importe où sur la description coche la ligne -->
          <label class="flex min-w-0 flex-1 items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              class="shrink-0 accent-bc-orange"
              :checked="selected.has(run.id)"
              :aria-label="`Sélectionner le run du ${formatDate(run.generated_at)}`"
              @change="toggle(run.id)"
            />
            <span class="min-w-0">
            <span class="text-bc-text-primary">{{ formatDate(run.generated_at) }}</span>
            <span class="ml-2 text-xs text-bc-text-secondary font-mono">
              {{ run.models.length }} modèle{{ run.models.length > 1 ? 's' : '' }} — {{ run.models.map((m) => m.name).join(', ') }}
            </span>
            </span>
          </label>
          <div class="flex items-center gap-2 shrink-0">
            <button
              v-if="run.to_judge"
              type="button"
              @click="judgeRun(run.id)"
              :disabled="running || !judge"
              :title="judge ? `Note les réponses en attente avec ${judge}, sans relancer les modèles` : 'Aucun juge disponible (Paramétrage → Benchmark)'"
              class="px-2 py-1 rounded-bc border-2 border-bc-border-strong bg-bc-surface-alt text-xs text-bc-orange-light shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
            >
              Noter {{ run.to_judge }} réponse{{ run.to_judge > 1 ? 's' : '' }}
            </button>
            <button @click="viewingRunId = run.id" title="Voir les résultats" class="p-1.5 rounded-md text-bc-text-secondary hover:text-bc-text-primary hover:bg-bc-surface-alt cursor-pointer">
              <EyeIcon class="w-4 h-4" />
            </button>
            <button @click="removeRun(run.id)" :disabled="deletingId === run.id" title="Supprimer le fichier" class="p-1.5 rounded-md text-bc-danger/80 hover:text-bc-danger hover:bg-bc-surface-alt disabled:opacity-40 cursor-pointer">
              <TrashIcon class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
      <p v-if="deleteError" class="mt-2 text-sm text-bc-danger">{{ deleteError }}</p>
    </section>

    <BenchmarkRunViewModal v-if="viewingRunId" :id="viewingRunId" @close="viewingRunId = null" />
  </div>
</template>

<script setup>
// Onglet « Runs » de la page Benchmark : historique des fichiers de run (benchmark_tool/results/), consultation
// d'un run (BenchmarkRunViewModal : détail, relance des tests ratés, téléchargement) et suppression
import { ref, computed, onMounted, watch } from 'vue'
import { EyeIcon, TrashIcon } from '@heroicons/vue/24/outline'
import BenchmarkRunViewModal from './BenchmarkRunViewModal.vue'

const { running, runBenchmark } = useBenchmarkRun()
const { judge, loadDefaultJudge } = useDefaultJudge()
onMounted(loadDefaultJudge)
const judgeRun = (id) => runBenchmark({ judgeRuns: [id], judgeModel: judge.value })

const runs = ref([])
const loadingRuns = ref(true)
const runsError = ref('')
const deletingId = ref(null)
const deleteError = ref('')
const viewingRunId = ref(null)

async function loadRuns() {
  loadingRuns.value = true
  runsError.value = ''
  try {
    runs.value = await $fetch('/api/benchmark/results')
  } catch (e) {
    runsError.value = e.data?.statusMessage ?? 'Erreur lors du chargement des runs'
  } finally {
    loadingRuns.value = false
  }
}

async function removeRun(id) {
  if (!confirm('Supprimer ce fichier de résultats ?')) return
  deletingId.value = id
  deleteError.value = ''
  try {
    await $fetch(`/api/benchmark/results/${id}`, { method: 'DELETE' })
    await loadRuns()
  } catch (e) {
    deleteError.value = e.data?.statusMessage ?? 'Erreur lors de la suppression'
  } finally {
    deletingId.value = null
  }
}

// --- Sélection multiple
// Un Set d'ids, remplacé (pas modifié sur place) à chaque changement : Vue suit alors le .has() du template
// sans dépendre de la réactivité des Set.
const selected = ref(new Set())
const allSelected = computed(() => runs.value.length > 0 && runs.value.every((r) => selected.value.has(r.id)))

function toggle(id) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}
function toggleAll() {
  selected.value = allSelected.value ? new Set() : new Set(runs.value.map((r) => r.id))
}

// la liste rechargée (suppression, nouveau run) : on oublie les ids qui n'existent plus
watch(runs, (list) => {
  const ids = new Set(list.map((r) => r.id))
  selected.value = new Set([...selected.value].filter((id) => ids.has(id)))
})

const bulkDeleting = ref(false)
const bulkDone = ref(0)
const bulkTotal = ref(0)

// Une requête DELETE par run, l'une après l'autre, avec la route de suppression unitaire : pas de route « en masse »
// à maintenir, et une erreur sur un fichier n'empêche pas de supprimer les autres (signalées à la fin).
async function removeSelected() {
  const ids = [...selected.value]
  if (!ids.length) return
  if (!confirm(`Supprimer ${ids.length} fichier${ids.length > 1 ? 's' : ''} de résultats ? Le comparatif n'est pas modifié.`)) return
  bulkDeleting.value = true
  bulkDone.value = 0
  bulkTotal.value = ids.length
  deleteError.value = ''
  const failed = []
  for (const id of ids) {
    try {
      await $fetch(`/api/benchmark/results/${id}`, { method: 'DELETE' })
    } catch (e) {
      failed.push(e.data?.statusMessage ?? id)
    }
    bulkDone.value++
  }
  if (failed.length) deleteError.value = `${failed.length} suppression${failed.length > 1 ? 's' : ''} en échec : ${failed.join(' ; ')}`
  bulkDeleting.value = false
  await loadRuns()
}

function formatDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
}

onMounted(loadRuns)

// fin d'un benchmark : un nouveau run est apparu
watch(running, (now, before) => {
  if (before && !now) loadRuns()
})
</script>
