<template>
  <!-- Réglages de Strata (onglet d'un fournisseur compatible OpenAI dont le conteneur est Strata) : variables de
       strata.env (chargé par son docker-compose), appliquées en recréant le conteneur -->
  <section class="mb-4">
    <h3 class="mb-1 font-display text-sm font-semibold uppercase tracking-wide text-bc-text-secondary">Réglages de Strata</h3>

    <p v-if="loading" class="text-sm text-bc-text-secondary">Lecture des réglages…</p>
    <p v-else-if="error" class="text-sm text-bc-danger">{{ error }}</p>

    <template v-else-if="config">
      <p class="mb-2 text-xs text-bc-text-secondary">
        <template v-if="config.env_file">
          Fichier <span class="font-mono">{{ config.env_file }}</span>, chargé par le docker-compose (la clé API reste dans le docker-compose).
          Copie de sécurité : <span class="font-mono">strata.env.bak</span>.
        </template>
        <span v-else class="text-bc-warning">
          Pas de fichier strata.env à côté du docker-compose<template v-if="config.compose_dir"> ({{ config.compose_dir }})</template> : lecture seule.
        </span>
      </p>

      <!-- strata.env ≠ conteneur : appliquer = recréer le conteneur -->
      <div
        v-if="config.pending.length || waiting"
        class="mb-3 flex flex-wrap items-center gap-3 rounded-bc border border-bc-warning-dark bg-bc-warning-tint px-3 py-2 text-xs text-bc-warning"
      >
        <template v-if="waiting">
          <span>Strata redémarre…</span>
          <span v-if="lastLine" class="font-mono text-bc-text-secondary break-all">{{ lastLine }}</span>
        </template>
        <template v-else>
          <span>
            strata.env diffère du conteneur ({{ config.pending.join(', ') }}) : appliquer recrée le conteneur
            (~20 s sans Strata ; un nouveau modèle est d'abord téléchargé).
          </span>
          <button type="button" @click="apply" :disabled="applying" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">
            {{ applying ? 'Recréation…' : 'Appliquer' }}
          </button>
        </template>
        <span v-if="applyError" class="text-bc-danger">{{ applyError }}</span>
      </div>
      <p v-if="restartedModel" class="mb-2 text-xs text-bc-green">✓ Strata a redémarré ({{ restartedModel }}).</p>

      <div class="overflow-x-auto rounded-bc border border-bc-border">
        <table class="w-full text-sm border-collapse">
          <thead>
            <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
              <th class="py-1.5 px-3 font-medium">Réglage</th>
              <th class="py-1.5 px-3 font-medium" title="Ce que le preset « docker » de Strata utilise réellement">En service</th>
              <th class="py-1.5 px-3 font-medium">strata.env</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="v in config.variables" :key="v.name" class="border-b border-bc-border last:border-b-0 align-top">
              <td class="py-1.5 px-3 text-xs" :title="v.description">
                <span class="text-bc-text-primary">{{ v.label }}</span>
                <span class="block font-mono text-bc-text-secondary">{{ v.name }}</span>
              </td>
              <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary break-all">{{ v.preset_value ?? v.value ?? '—' }}</td>
              <td class="py-1.5 px-3 text-xs">
                <select
                  v-if="v.options"
                  v-model="draft[v.name]"
                  :disabled="!config.env_file"
                  :aria-label="v.label"
                  :title="v.description"
                  class="px-2 py-1 rounded-bc bg-bc-surface-alt border text-sm font-mono text-bc-text-primary focus:outline-none focus:border-bc-orange disabled:opacity-50"
                  :class="isChanged(v) ? 'border-bc-orange' : 'border-bc-border'"
                >
                  <option value="">— non défini</option>
                  <option v-for="o in v.options" :key="o" :value="o">{{ o }}</option>
                </select>
                <input
                  v-else
                  v-model.trim="draft[v.name]"
                  type="text"
                  :disabled="!config.env_file"
                  :aria-label="v.label"
                  :title="v.description"
                  placeholder="non défini"
                  class="w-full min-w-48 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange disabled:opacity-50"
                  :class="isChanged(v) ? 'border-bc-orange' : 'border-bc-border'"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="config.env_file" class="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" @click="save" :disabled="saving || !changedNames.length" class="px-3 py-1 text-xs font-semibold rounded-bc border-2 border-bc-border-strong bg-bc-orange text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:border-bc-border disabled:shadow-none">
          {{ saving ? 'Enregistrement…' : `Enregistrer dans strata.env${changedNames.length ? ` (${changedNames.length})` : ''}` }}
        </button>
        <button v-if="changedNames.length" type="button" @click="resetDraft" class="text-xs text-bc-text-secondary hover:underline cursor-pointer">Annuler</button>
        <span v-if="saveError" class="text-xs text-bc-danger">{{ saveError }}</span>
      </div>
      <p class="mt-2 text-xs text-bc-text-secondary">
        Strata enregistre ces réglages dans son preset : vider un champ ne remet pas la valeur par défaut (le preset garde la dernière),
        écrire plutôt la valeur voulue. Changer de modèle : fenêtre « Modèles Strata » de la page Modèles. Un réglage à la fois,
        puis vérifier « En service » et les logs (méthode du STRATA.md).
      </p>
    </template>
  </section>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'

const props = defineProps({
  providerId: { type: String, required: true },
})

const config = ref(null)
const loading = ref(true)
const error = ref('')
const draft = reactive({}) // NOM → valeur du champ ('' = non défini)

async function load() {
  try {
    config.value = await $fetch(`/api/providers/${props.providerId}/strata/config`)
    resetDraft()
    error.value = ''
  } catch (e) {
    error.value = e?.data?.statusMessage ?? 'Impossible de lire les réglages de Strata.'
  }
}
onMounted(async () => {
  await load()
  loading.value = false
})

function resetDraft() {
  for (const v of config.value?.variables ?? []) draft[v.name] = v.file_value ?? ''
}
const isChanged = (v) => (draft[v.name] ?? '') !== (v.file_value ?? '')
const changedNames = computed(() => (config.value?.variables ?? []).filter(isChanged).map((v) => v.name))

const saving = ref(false)
const saveError = ref('')
async function save() {
  saving.value = true
  saveError.value = ''
  try {
    const changes = Object.fromEntries(changedNames.value.map((n) => [n, draft[n] === '' ? null : draft[n]]))
    await $fetch(`/api/providers/${props.providerId}/strata/config`, { method: 'PUT', body: { changes } })
    await load()
  } catch (e) {
    saveError.value = e?.data?.statusMessage ?? 'Échec de l\'enregistrement.'
  } finally {
    saving.value = false
  }
}

const { waiting, lastLine, readyModel, waitReady } = useStrataStatus()
const applying = ref(false)
const applyError = ref('')
const restartedModel = ref(null) // affiché une fois les réglages relus (sinon la relecture efface une saisie en cours)
async function apply() {
  applying.value = true
  applyError.value = ''
  restartedModel.value = null
  try {
    await $fetch(`/api/providers/${props.providerId}/strata/apply`, { method: 'POST' })
    applying.value = false
    await waitReady(props.providerId)
    await load()
    restartedModel.value = readyModel.value
  } catch (e) {
    applyError.value = e?.data?.statusMessage ?? 'Échec de la recréation du conteneur.'
  } finally {
    applying.value = false
  }
}
</script>
