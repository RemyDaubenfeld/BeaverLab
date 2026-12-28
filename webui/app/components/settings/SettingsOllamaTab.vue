<template>
  <!-- Onglet Ollama : configuration du serveur (variables OLLAMA_*), lue dans le conteneur Docker ou le service
       systemd ; modifiable quand le conteneur charge ollama.env (Docker Compose) -->
  <section>
    <!-- le titre « Ollama » est porté par l'onglet -->
    <p v-if="config" class="mb-2 text-xs text-bc-text-secondary">
      <template v-if="config.env_file">Configuration lue dans le conteneur Docker d'Ollama, modifiable : <span class="font-mono">{{ config.env_file }}</span>.</template>
      <template v-else>Lecture seule — {{ sourceLabel }}.</template>
    </p>

    <p v-if="pending" class="text-sm text-bc-text-secondary">Lecture de la configuration…</p>
    <p v-else-if="error" class="text-sm text-bc-danger">Impossible de lire la configuration d'Ollama.</p>

    <template v-else-if="config">
      <!-- ce que la configuration change pour la WebUI -->
      <div class="mb-3 grid gap-2 sm:grid-cols-3 text-xs">
        <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
          <div class="text-bc-text-secondary">KV cache</div>
          <div class="font-mono text-sm text-bc-text-primary">{{ config.kv_cache_type }}</div>
          <div class="text-bc-text-secondary">{{ kvSummary }}</div>
        </div>
        <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
          <div class="text-bc-text-secondary">Contexte par défaut</div>
          <div class="font-mono text-sm text-bc-text-primary">{{ config.default_num_ctx }} tokens</div>
          <div class="text-bc-text-secondary">pour les modèles sans num_ctx dans leur modelfile</div>
        </div>
        <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
          <div class="text-bc-text-secondary">Déchargement auto</div>
          <div class="font-mono text-sm text-bc-text-primary">{{ value('OLLAMA_KEEP_ALIVE') ?? '5m' }}</div>
          <div class="text-bc-text-secondary">après la dernière utilisation d'un modèle</div>
        </div>
      </div>
      <p class="mb-3 text-xs text-bc-text-secondary">
        Le format du KV cache et le contexte par défaut sont pris en compte dans l'estimation mémoire des modèles (colonne VRAM, fiche d'un modèle → Contexte).
      </p>

      <div
        v-if="config.pending.length"
        class="mb-3 flex flex-wrap items-center gap-3 rounded-bc border border-bc-warning-dark bg-bc-warning-tint px-3 py-2 text-xs text-bc-warning"
      >
        <span>
          ollama.env modifié (<span class="font-mono">{{ config.pending.join(', ') }}</span>) : à appliquer en recréant le conteneur ollama
          (les modèles chargés sont déchargés, Ollama est indisponible quelques secondes).
        </span>
        <button type="button" @click="applyOllama" :disabled="applying" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">{{ applying ? 'Redémarrage…' : 'Appliquer (redémarrer Ollama)' }}</button>
        <span v-if="applyError" class="text-bc-danger">{{ applyError }}</span>
      </div>

      <p
        v-if="config.unknown.length"
        class="mb-3 rounded-bc border border-bc-warning-dark bg-bc-warning-tint px-3 py-2 text-xs text-bc-warning"
      >
        Variable{{ config.unknown.length > 1 ? 's' : '' }} définie{{ config.unknown.length > 1 ? 's' : '' }} mais inconnue{{ config.unknown.length > 1 ? 's' : '' }} d'Ollama, donc sans effet :
        <span class="font-mono">{{ config.unknown.join(', ') }}</span>.
        <template v-if="config.unknown.includes('OLLAMA_NUM_GPU')">
          Pour forcer les couches sur le GPU, c'est le paramètre <span class="font-mono">num_gpu</span> d'un modèle (fiche du modèle → Paramètres).
        </template>
        <template v-for="name in unknownInFile" :key="name">
          <button type="button" @click="saveOllama({ [name]: null })" class="ml-1 underline hover:text-bc-text-primary cursor-pointer">Retirer {{ name }} de ollama.env</button>
        </template>
      </p>

      <div class="overflow-x-auto rounded-bc border border-bc-border">
        <table class="w-full text-sm border-collapse">
          <thead>
            <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
              <th class="py-1.5 px-3 font-medium">Variable</th>
              <th class="py-1.5 px-3 font-medium">Valeur</th>
              <th class="py-1.5 px-3 font-medium">Rôle</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="v in config.variables" :key="v.name" class="border-b border-bc-border last:border-b-0 align-top">
              <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary whitespace-nowrap">{{ v.name }}</td>
              <td class="py-1.5 px-3 font-mono text-xs whitespace-nowrap">
                <!-- modification : champ vide = variable retirée (valeur par défaut d'Ollama) -->
                <input
                  v-if="ollamaEditing && v.editable" v-model.trim="ollamaEdit[v.name]" type="text" :placeholder="v.default" :aria-label="v.name"
                  class="w-36 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange"
                  @keydown.enter.prevent="saveOllamaEdit" @keydown.esc="ollamaEditing = false"
                />
                <template v-else>
                  <span v-if="v.value != null" class="text-bc-text-primary">{{ v.value }}</span>
                  <span v-else class="text-bc-text-secondary" title="Non définie : valeur par défaut d'Ollama">{{ v.default }} <span class="italic">(défaut)</span></span>
                  <span v-if="config.env_file && (v.file_value ?? null) !== v.value" class="ml-1 text-bc-warning" title="Valeur de ollama.env, pas encore appliquée">→ {{ v.file_value ?? 'défaut' }}</span>
                </template>
              </td>
              <td class="py-1.5 px-3 text-xs text-bc-text-secondary">{{ v.description }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="config.env_file" class="mt-2 flex flex-wrap items-center gap-3 text-xs">
        <template v-if="ollamaEditing">
          <button type="button" @click="saveOllamaEdit" :disabled="ollamaSaving" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">{{ ollamaSaving ? 'Écriture…' : 'Enregistrer dans ollama.env' }}</button>
          <button type="button" @click="ollamaEditing = false" class="text-bc-text-secondary hover:underline cursor-pointer">Annuler</button>
        </template>
        <button v-else type="button" @click="startOllamaEdit" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">Modifier</button>
        <span v-if="ollamaError" class="text-bc-danger">{{ ollamaError }}</span>
        <span class="text-bc-text-secondary">
          Champ vide = valeur par défaut d'Ollama. Adresse et dossier des modèles restent en lecture seule (les changer couperait la WebUI d'Ollama).
          Copie de sécurité : <span class="font-mono">ollama.env.bak</span>.
        </span>
      </div>
      <p v-else class="mt-2 text-xs text-bc-text-secondary">
        Pour les modifier : {{ howToChange }}, puis redémarrer Ollama.
      </p>
    </template>
  </section>
</template>

<script setup>
import { ref, reactive, computed } from 'vue'

const { data: config, pending, error, refresh: refreshConfig } = useFetch('/api/ollama-config')
const { saved, defaults } = useSettingsForm()
const { refresh: refreshModels } = useModels()
const { refresh: refreshStatus } = useOllamaStatus()

const value = (name) => config.value?.variables.find((v) => v.name === name)?.value ?? null

// --- Modification des variables d'Ollama (ollama.env, puis conteneur recréé) ---------------------
const ollamaEditing = ref(false)
const ollamaEdit = reactive({})
const ollamaSaving = ref(false)
const ollamaError = ref('')
// variables inconnues présentes dans ollama.env (et pas seulement dans l'environnement du conteneur) : retirables
const unknownInFile = computed(() => (config.value?.unknown ?? []).filter((n) => config.value.env_file_names.includes(n)))

function startOllamaEdit() {
  ollamaError.value = ''
  for (const v of config.value.variables) if (v.editable) ollamaEdit[v.name] = v.file_value ?? ''
  ollamaEditing.value = true
}

async function saveOllama(changes) {
  ollamaSaving.value = true
  ollamaError.value = ''
  try {
    await $fetch('/api/ollama-config', { method: 'PUT', body: { changes } })
    ollamaEditing.value = false
    await refreshConfig()
  } catch (e) {
    ollamaError.value = e?.data?.statusMessage ?? 'Échec de l\'écriture.'
  } finally {
    ollamaSaving.value = false
  }
}

// seules les valeurs changées sont envoyées ; champ vidé = variable retirée (null)
function saveOllamaEdit() {
  const changes = {}
  for (const v of config.value.variables) {
    if (!v.editable) continue
    const after = ollamaEdit[v.name] ?? ''
    if (after !== (v.file_value ?? '')) changes[v.name] = after === '' ? null : after
  }
  if (!Object.keys(changes).length) {
    ollamaEditing.value = false
    return
  }
  saveOllama(changes)
}

const applying = ref(false)
const applyError = ref('')
async function applyOllama() {
  applying.value = true
  applyError.value = ''
  try {
    await $fetch('/api/ollama-config/apply', { method: 'POST' })
    // Ollama répond quelques secondes après la recréation du conteneur
    for (let i = 0; i < 30; i++) {
      const s = await $fetch('/api/settings/test-provider', { method: 'POST', body: { type: 'ollama', url: saved.value?.ollama_url || defaults.value.ollama_url } }).catch(() => null)
      if (s?.ok) break
      await new Promise((r) => setTimeout(r, 1000))
    }
    await Promise.allSettled([refreshConfig(), refreshStatus(), refreshModels()])
  } catch (e) {
    applyError.value = e?.data?.statusMessage ?? 'Échec du redémarrage.'
  } finally {
    applying.value = false
  }
}

const sourceLabel = computed(() => ({
  docker: 'lue dans le conteneur Docker d\'Ollama',
  systemd: 'lue dans le service systemd « ollama »',
  defaults: 'configuration introuvable (ni conteneur Docker, ni service systemd) : valeurs par défaut d\'Ollama supposées',
}[config.value?.source]))

const howToChange = computed(() => ({
  docker: 'variables d\'environnement du conteneur (section environment du docker-compose, ou docker run -e)',
  systemd: 'sudo systemctl edit ollama (lignes Environment="…")',
  defaults: 'variables d\'environnement du processus Ollama',
}[config.value?.source]))

const kvSummary = computed(() => ({
  f16: '2 octets par valeur (non compressé)',
  q8_0: '≈ 1,06 octet par valeur : moitié moins de mémoire qu\'en f16',
  q4_0: '≈ 0,56 octet par valeur : 3,5 fois moins qu\'en f16',
}[config.value?.kv_cache_type]))
</script>
