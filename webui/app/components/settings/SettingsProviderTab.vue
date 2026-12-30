<template>
  <!-- Fournisseur ajouté (llama.cpp : llama-server en mode routeur) : configuration du serveur en lecture seule,
       presets modifiables (models.ini, synchronisé avec les modèles d'Ollama) -->
  <section>
    <p class="mb-2 text-xs text-bc-text-secondary">
      Configuration lue dans le container Docker <span class="font-mono">{{ provider.container }} ({{ provider.url }})</span>.
    </p>

    <p v-if="providerConfigLoading" class="text-sm text-bc-text-secondary">Lecture de la configuration…</p>
    <p v-else-if="providerConfigError" class="text-sm text-bc-danger">{{ providerConfigError }}</p>

    <template v-else-if="providerConfig">
      <p v-if="!providerConfig.reachable" class="mb-3 text-sm text-bc-danger">llama-server ne répond pas sur {{ provider.url }} : version et presets indisponibles.</p>

      <div v-else class="mb-3 grid gap-2 sm:grid-cols-3 text-xs">
        <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
          <div class="text-bc-text-secondary">Version</div>
          <div class="font-mono text-sm text-bc-text-primary">{{ providerConfig.version ?? '?' }}</div>
          <div class="text-bc-text-secondary">{{ providerConfig.role === 'router' ? 'mode routeur : un preset par modèle' : 'un seul modèle' }}</div>
        </div>
        <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
          <div class="text-bc-text-secondary">Modèles chargés en même temps</div>
          <div class="font-mono text-sm text-bc-text-primary">{{ providerConfig.max_instances ?? '?' }}</div>
          <div class="text-bc-text-secondary">au-delà, le plus ancien est déchargé</div>
        </div>
        <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
          <div class="text-bc-text-secondary">Chargement automatique</div>
          <div class="font-mono text-sm text-bc-text-primary">{{ providerConfig.autoload == null ? '?' : providerConfig.autoload ? 'oui' : 'non' }}</div>
          <div class="text-bc-text-secondary">un preset se charge à sa première requête</div>
        </div>
      </div>

      <div v-if="providerConfig.container" class="mb-3">
        <p class="mb-1 text-xs text-bc-text-secondary">Commande du conteneur <span class="font-mono">{{ providerConfig.container.name }}</span></p>
        <pre v-if="providerConfig.container.args" class="overflow-x-auto rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2 font-mono text-xs text-bc-text-primary whitespace-pre-wrap">{{ providerConfig.container.args.join(' ') }}</pre>
        <p v-else class="text-xs text-bc-warning">Conteneur introuvable (pas de Docker, ou pas de conteneur de ce nom).</p>
      </div>

      <!-- dossiers de l'ordinateur montés dans le conteneur (volumes du docker-compose) -->
      <div v-if="providerConfig.container?.mounts.length" class="mb-3">
        <p class="mb-1 text-xs text-bc-text-secondary">
          Dossiers montés dans le conteneur<template v-if="providerConfig.container.compose_dir"> — docker-compose dans <span class="font-mono">{{ providerConfig.container.compose_dir }}</span></template>
        </p>
        <div class="overflow-x-auto rounded-bc border border-bc-border">
          <table class="w-full text-sm border-collapse">
            <thead>
              <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
                <th class="py-1.5 px-3 font-medium">Rôle</th>
                <th class="py-1.5 px-3 font-medium">Sur l'ordinateur</th>
                <th class="py-1.5 px-3 font-medium">Dans le conteneur</th>
                <th class="py-1.5 px-3 font-medium">Accès</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in providerConfig.container.mounts" :key="m.destination" class="border-b border-bc-border last:border-b-0">
                <td class="py-1.5 px-3 text-xs text-bc-text-primary whitespace-nowrap">
                  {{ m.role === 'presets' ? 'Fichier de presets' : m.role === 'models' ? 'Modèles' : 'Autre' }}
                  <span v-if="m.presets" class="text-bc-text-secondary">({{ m.presets }} preset{{ m.presets > 1 ? 's' : '' }})</span>
                </td>
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-primary break-all">{{ m.source }}</td>
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary">{{ m.destination }}</td>
                <td class="py-1.5 px-3 text-xs text-bc-text-secondary whitespace-nowrap">{{ m.readonly ? 'lecture seule' : 'lecture et écriture' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Presets : contenu de models.ini (un preset par modèle d'Ollama, ajouté/supprimé avec lui), modifiables -->
      <template v-if="presetsFile">
        <div class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p class="text-xs text-bc-text-secondary">
            Presets — <span class="font-mono">{{ presetsFile.file }}</span>, synchronisé avec les modèles d'Ollama
            <template v-if="lastSync">
              <span v-if="lastSync.error" class="text-bc-danger">(échec : {{ lastSync.error }})</span>
              <span v-else-if="lastSync.added.length || lastSync.removed.length">
                (dernière mise à jour : <template v-if="lastSync.added.length">+ {{ lastSync.added.join(', ') }}</template><template v-if="lastSync.added.length && lastSync.removed.length"> ; </template><template v-if="lastSync.removed.length">− {{ lastSync.removed.join(', ') }}</template>)
              </span>
            </template>
          </p>
        </div>

        <div
          v-if="presetsFile.modified_after_start"
          class="mb-3 flex flex-wrap items-center gap-3 rounded-bc border border-bc-warning-dark bg-bc-warning-tint px-3 py-2 text-xs text-bc-warning"
        >
          <span>models.ini a changé depuis le démarrage de {{ provider.container }} : redémarrer pour appliquer (le modèle chargé sera déchargé).</span>
          <button type="button" @click="restartProvider" :disabled="restarting || tuning" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">{{ restarting ? 'Redémarrage…' : `Redémarrer ${provider.container}` }}</button>
          <span v-if="tuning">Redémarrage indisponible pendant le réglage automatique.</span>
          <span v-if="restartError" class="text-bc-danger">{{ restartError }}</span>
        </div>

        <p v-if="Object.keys(presetsFile.common).length" class="mb-2 text-xs text-bc-text-secondary">
          Communs à tous ([*]) :
          <span v-for="(v, k) in presetsFile.common" :key="k" class="mr-3 inline-block font-mono"><span class="text-bc-text-primary">{{ k }}</span> = {{ v }}</span>
        </p>

        <div class="overflow-x-auto rounded-bc border border-bc-border">
          <table class="w-full text-sm border-collapse">
            <thead>
              <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
                <th class="py-1.5 px-3 font-medium">Preset</th>
                <th class="py-1.5 px-3 font-medium">Modèle Ollama</th>
                <th class="py-1.5 px-3 font-medium">État</th>
                <th class="py-1.5 px-3 font-medium">Réglages</th>
                <th class="py-1.5 px-3 font-medium"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="preset in presetsFile.presets" :key="preset.name" class="border-b border-bc-border last:border-b-0 align-top">
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-primary whitespace-nowrap">
                  {{ preset.name }}
                  <span v-if="preset.auto" class="block font-sans text-bc-text-secondary">ajouté automatiquement</span>
                </td>
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary">
                  <template v-if="preset.ollama_models.length">{{ preset.ollama_models.join(', ') }}</template>
                  <span v-else class="font-sans">—</span>
                </td>
                <td class="py-1.5 px-3 text-xs whitespace-nowrap" :class="presetState(preset.name).cls">{{ presetState(preset.name).label }}</td>

                <!-- modification : champ vide = réglage retiré du preset (valeur de [*], ou celle de llama-server) -->
                <td v-if="editingPreset === preset.name" class="py-1.5 px-3 text-xs" @keydown.enter.prevent="savePreset(preset)" @keydown.esc="editingPreset = null">
                  <div class="flex flex-wrap gap-2">
                    <label v-for="k in editableKeys" :key="k" class="text-bc-text-secondary">
                      <span class="block font-mono">{{ k }}</span>
                      <input v-model.trim="presetEdit[k]" type="text" :placeholder="presetsFile.common[k] ?? ''" class="w-24 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
                    </label>
                  </div>
                  <label v-if="preset.images !== null" class="mt-2 flex items-start gap-2 text-bc-text-secondary">
                    <input v-model="presetImages" type="checkbox" class="mt-0.5 accent-bc-orange" />
                    <span>Lire les images, sur le processeur : pas de VRAM en plus, ~1 Go de RAM, et une lecture lente (environ 4 s par image pour gemma4:e2b, 30 s pour Qwen4 35B)</span>
                  </label>
                  <p v-if="presetEditError" class="mt-1 text-bc-danger">{{ presetEditError }}</p>
                </td>
                <td v-else class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary">
                  <span v-for="(v, k) in preset.values" v-show="!['model', 'mmproj', 'no-mmproj-offload'].includes(k)" :key="k" class="mr-3 inline-block break-all"><span class="text-bc-text-primary">{{ k }}</span> = {{ v }}</span>
                  <span v-if="preset.images !== null" class="inline-block font-body">images : {{ preset.images ? 'oui' : 'non' }}</span>
                  <template v-if="tunings[preset.name]">
                    <p v-if="tunings[preset.name].changed.length" class="font-body text-bc-warning">Réglage auto. du {{ tuningDate(preset.name) }} à refaire : {{ tunings[preset.name].changed.join(', ') }} modifié depuis</p>
                    <p v-else class="font-body text-bc-green" :title="tuningDetails(preset.name)">✓ Réglé automatiquement le {{ tuningDate(preset.name) }}</p>
                  </template>
                </td>

                <td class="py-1.5 px-3 text-xs whitespace-nowrap">
                  <template v-if="editingPreset === preset.name">
                    <button type="button" @click="savePreset(preset)" :disabled="presetSaving" class="mr-3 text-bc-green hover:underline cursor-pointer disabled:opacity-50">OK</button>
                    <button type="button" @click="editingPreset = null" class="text-bc-text-secondary hover:underline cursor-pointer">Annuler</button>
                  </template>
                  <template v-else>
                    <button type="button" @click="startPresetEdit(preset)" class="text-bc-text-secondary hover:text-bc-text-primary hover:underline cursor-pointer">Modifier</button>
                    <!-- MoE seulement : n-cpu-moe n'a pas de sens pour un modèle dense. Un seul réglage à la fois -->
                    <button
                      v-if="preset.values['n-cpu-moe'] != null"
                      type="button"
                      @click="tuningPreset = preset.name"
                      :disabled="tuning && !isTuning(preset.name)"
                      :title="tuning && !isTuning(preset.name) ? 'Un autre réglage automatique est en cours' : 'Chercher les meilleurs n-cpu-moe et ubatch-size'"
                      class="ml-3 hover:underline cursor-pointer disabled:text-bc-text-muted disabled:no-underline disabled:cursor-not-allowed"
                      :class="isTuning(preset.name) ? 'text-bc-green' : 'text-bc-text-secondary hover:text-bc-text-primary'"
                    >{{ isTuning(preset.name) ? 'Réglage en cours…' : 'Régler auto.' }}</button>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="mt-2 text-xs text-bc-text-secondary">
          Un modèle téléchargé dans Ollama reçoit son preset (MoE : n-cpu-moe = nombre de couches, tous les experts en RAM ; dense : n-gpu-layers = auto) ;
          un modèle supprimé perd le sien. Les presets écrits à la main sont gardés tels quels. Copie de sécurité : <span class="font-mono">models.ini.bak</span>.
        </p>
      </template>
      <p v-else class="text-xs text-bc-text-secondary">
        Fichier de presets introuvable (renseigner le conteneur du fournisseur, monté avec --models-preset).
      </p>
    </template>

    <PresetTuningModal
      v-if="tuningPreset"
      :provider-id="provider.id"
      :preset="tuningPreset"
      @close="tuningPreset = null"
      @applied="loadProviderConfig(provider.id)"
    />
  </section>
</template>

<script setup>
import { ref, reactive, onMounted, watch } from 'vue'

const props = defineProps({
  provider: { type: Object, required: true }, // fournisseur ENREGISTRÉ de l'onglet : { id, name, type, url, container }
})
// raccourci pour le template et les fonctions : le fournisseur ne change pas pendant la vie du composant (:key)
const provider = props.provider

// Configuration du fournisseur, relue à chaque ouverture de l'onglet, après une synchronisation des presets avec
// les modèles d'Ollama (pour couvrir aussi les modèles téléchargés en ligne de commande)
const providerConfig = ref(null) // ce que llama-server a chargé
const presetsFile = ref(null) // ce qu'il y a dans models.ini
const tunings = ref({}) // presets déjà passés au réglage automatique : { nom: { date, changed, gen, read, freeMib } }
const lastSync = ref(null)
const editableKeys = ref([])
const providerConfigLoading = ref(false)
const providerConfigError = ref('')
const editingPreset = ref(null) // nom du preset en cours de modification

async function loadProviderConfig(id, { sync = false } = {}) {
  providerConfigError.value = ''
  try {
    if (sync) await $fetch(`/api/providers/${id}/sync`, { method: 'POST' }).catch(() => null)
    const res = await $fetch(`/api/providers/${id}/config`)
    if (provider.id !== id) return
    providerConfig.value = res.config
    presetsFile.value = res.presets_file
    tunings.value = res.tunings ?? {}
    lastSync.value = res.last_sync
    editableKeys.value = res.editable_keys
  } catch (e) {
    providerConfigError.value = e?.data?.statusMessage ?? 'Impossible de lire la configuration.'
  }
}

// à l'ouverture de l'onglet (la page monte un composant par fournisseur : :key)
onMounted(async () => {
  providerConfigLoading.value = true
  await loadProviderConfig(props.provider.id, { sync: true })
  providerConfigLoading.value = false
})

// état d'un preset d'après llama-server ; absent de sa liste = ajouté à models.ini depuis son démarrage
function presetState(name) {
  const p = providerConfig.value?.presets.find((x) => x.id === name)
  if (!p) return { label: 'après redémarrage', cls: 'text-bc-warning' }
  return p.loaded ? { label: 'chargé', cls: 'text-bc-green' } : { label: 'déchargé', cls: 'text-bc-text-secondary' }
}

// modification d'un preset (écrite tout de suite dans models.ini, appliquée au prochain redémarrage)
const presetEdit = reactive({})
const presetImages = ref(false) // projecteur d'images du preset
const presetEditError = ref('')
const presetSaving = ref(false)

function startPresetEdit(preset) {
  editingPreset.value = preset.name
  presetEditError.value = ''
  presetImages.value = !!preset.images
  for (const k of editableKeys.value) presetEdit[k] = preset.values[k] ?? ''
}

async function savePreset(preset) {
  // seules les valeurs changées sont envoyées ; champ vidé = réglage retiré (null)
  const changes = {}
  for (const k of editableKeys.value) {
    const before = preset.values[k] ?? ''
    if (presetEdit[k] !== before) changes[k] = presetEdit[k] === '' ? null : presetEdit[k]
  }
  const images = presetImages.value !== !!preset.images ? presetImages.value : undefined
  if (!Object.keys(changes).length && images === undefined) {
    editingPreset.value = null
    return
  }
  presetSaving.value = true
  presetEditError.value = ''
  try {
    await $fetch(`/api/providers/${provider.id}/presets/${encodeURIComponent(preset.name)}`, { method: 'PUT', body: { changes, images } })
    editingPreset.value = null
    await loadProviderConfig(provider.id)
  } catch (e) {
    presetEditError.value = e?.data?.statusMessage ?? 'Échec de l\'enregistrement.'
  } finally {
    presetSaving.value = false
  }
}

// réglage automatique : il continue fenêtre fermée (usePresetTuning.js) ; tuningPreset = preset de la fenêtre ouverte
const { running: tuning, isTarget, result: tuningResult } = usePresetTuning()
const tuningPreset = ref(null)
const isTuning = (name) => tuning.value && isTarget(provider.id, name)
// « réglages actuels déjà bons » : rien n'est appliqué, mais le preset est désormais marqué comme réglé
watch(tuningResult, (r) => { if (r?.keepCurrent) loadProviderConfig(provider.id) })

const tuningDate = (name) => new Date(tunings.value[name].date).toLocaleDateString('fr-FR')
function tuningDetails(name) {
  const { gen, read, freeMib } = tunings.value[name]
  const speed = (v) => (v == null ? '?' : v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }))
  return `Mesuré : génération ${speed(gen)} tok/s, lecture du prompt ${speed(read)} tok/s, ${freeMib ?? '?'} Mio de VRAM libres`
}

const restarting = ref(false)
const restartError = ref('')
async function restartProvider() {
  restarting.value = true
  restartError.value = ''
  try {
    await $fetch(`/api/providers/${provider.id}/restart`, { method: 'POST' })
    // llama-server met quelques secondes à répondre après le redémarrage du conteneur
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      const probe = await $fetch('/api/settings/test-provider', { method: 'POST', body: { type: 'llamacpp', url: provider.url, id: provider.id } }).catch(() => null)
      if (probe?.ok) break
    }
    await loadProviderConfig(provider.id)
  } catch (e) {
    restartError.value = e?.data?.statusMessage ?? 'Échec du redémarrage.'
  } finally {
    restarting.value = false
  }
}
</script>
