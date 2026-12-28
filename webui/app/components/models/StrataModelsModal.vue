<template>
  <!-- Catalogue des modèles de Strata : ses propres versions seulement (un GGUF venu d'ailleurs est refusé). Taille du
       téléchargement et avertissements calculés par Strata pour cette machine (`strata launch --plan`) ; « Utiliser »
       écrit FAMILY/MODEL dans strata.env et recrée le conteneur (Strata télécharge ce qui manque au démarrage). -->
  <Modal size="xl" @close="emit('close')">
    <template #header>Modèles Strata<template v-if="providers.length > 1"> — {{ providerName }}</template></template>
    <template #actions>
      <select v-if="providers.length > 1" v-model="providerId" aria-label="Fournisseur Strata" class="mr-2 px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-xs text-bc-text-primary focus:outline-none focus:border-bc-orange">
        <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <button
        v-if="data?.catalog && !data.running"
        type="button"
        @click="compute"
        title="Relance `strata launch --plan` pour chaque variante (~1 min) : après une mise à jour de Strata, ou un téléchargement hors de la WebUI"
        class="mr-2 px-2.5 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
      >
        Recalculer
      </button>
    </template>

    <p class="mb-3 text-xs leading-relaxed text-bc-text-secondary">
      Strata ne fait tourner que ses propres versions des modèles. Taille = téléchargement ; avertissements calculés par Strata pour
      cette machine. Pas d'avertissement ne garantit pas un démarrage sur 4 Go (voir STRATA.md).
      <template v-if="data?.catalog">
        Catalogue de Strata {{ data.catalog.version ?? '?' }}, calculé le {{ fmtDate(data.catalog.generated_at) }}.
        <span v-if="outdated" class="text-bc-warning">Strata est passé en {{ data.image_version }} : recalculer.</span>
      </template>
    </p>

    <p v-if="loading" class="text-sm text-bc-text-secondary">Lecture du catalogue…</p>
    <p v-else-if="loadError" class="text-sm text-bc-danger">{{ loadError }}</p>

    <template v-else-if="data">
      <!-- redémarrage après « Utiliser » -->
      <div v-if="waiting || useError || readyModel" class="mb-3 rounded-bc border px-3 py-2 text-xs" :class="useError ? 'border-bc-danger text-bc-danger' : waiting ? 'border-bc-warning-dark bg-bc-warning-tint text-bc-warning' : 'border-bc-border text-bc-green'">
        <template v-if="useError">{{ useError }}</template>
        <template v-else-if="waiting">
          Strata redémarre sur {{ switching }} (téléchargement d'abord s'il manque des fichiers : à suivre aussi dans Logs → {{ providerName }})…
          <span v-if="lastLine" class="block mt-1 font-mono text-bc-text-secondary break-all">{{ lastLine }}</span>
        </template>
        <template v-else>✓ Strata sert maintenant {{ readyModel }}.</template>
      </div>

      <div v-if="data.running || !data.catalog" class="mb-3 text-sm text-bc-text-secondary">
        <template v-if="data.running">
          Calcul du catalogue… {{ data.progress?.total ? `${data.progress.done} / ${data.progress.total} variantes` : 'liste des familles' }}
        </template>
        <template v-else>
          <p v-if="data.error" class="mb-2 text-bc-danger">{{ data.error }}</p>
          <p class="mb-2">Le catalogue n'a pas encore été calculé : Strata décrit chaque variante (~1 min, rien n'est téléchargé).</p>
          <button type="button" @click="compute" class="px-3 py-1 text-xs font-semibold rounded-bc border-2 border-bc-border-strong bg-bc-orange text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none">Calculer le catalogue</button>
        </template>
      </div>

      <template v-if="data.catalog">
        <div class="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-bc-text-secondary">
          <label class="flex items-center gap-1.5 cursor-pointer select-none">
            <input v-model="hideUnavailable" type="checkbox" class="accent-bc-orange" />
            Masquer les variantes inutilisables sur cette carte
          </label>
          <label class="flex items-center gap-1.5 cursor-pointer select-none">
            <input v-model="onlyClean" type="checkbox" class="accent-bc-orange" />
            Sans avertissement seulement
          </label>
          <span v-if="data.current">En service : <span class="font-mono text-bc-text-primary">{{ data.current.family }} / {{ data.current.model }}</span></span>
        </div>

        <div v-for="f in families" :key="f.id" class="mb-4">
          <h3 class="mb-1 text-sm text-bc-text-primary">{{ f.title }} <span class="font-mono text-xs text-bc-text-secondary">{{ f.id }}</span></h3>
          <div class="overflow-x-auto rounded-bc border border-bc-border">
            <table class="w-full text-sm border-collapse">
              <thead>
                <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
                  <th class="py-1.5 px-3 font-medium">Variante</th>
                  <th class="py-1.5 px-3 font-medium">Téléchargement</th>
                  <th class="py-1.5 px-3 font-medium">État</th>
                  <th class="py-1.5 px-3 font-medium"><span class="sr-only">Action</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="v in f.variants" :key="v.model" class="border-b border-bc-border last:border-b-0 align-top">
                  <td class="py-1.5 px-3 font-mono text-xs text-bc-text-primary whitespace-nowrap">{{ v.model }}</td>
                  <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary whitespace-nowrap" :title="v.download_text">
                    {{ isInstalled(f.id, v) ? '—' : v.download_gb != null ? `${fmtGb(v.download_gb)} Go` : '?' }}
                  </td>
                  <td class="py-1.5 px-3 text-xs">
                    <span class="flex flex-wrap gap-1">
                      <span v-if="isCurrent(f.id, v)" class="rounded-bc border border-bc-green px-1.5 text-bc-green">en service</span>
                      <span v-else-if="isInstalled(f.id, v)" class="rounded-bc border border-bc-border px-1.5 text-bc-text-secondary">installé</span>
                      <span v-for="(w, i) in v.warnings" :key="i" :title="w.text" class="rounded-bc border px-1.5" :class="WARNING_STYLE[w.kind].cls">{{ WARNING_STYLE[w.kind].label }}</span>
                    </span>
                  </td>
                  <td class="py-1.5 px-3 text-xs text-right whitespace-nowrap">
                    <template v-if="confirming === key(f.id, v)">
                      <span class="mr-2 text-bc-text-secondary">
                        {{ isInstalled(f.id, v) ? 'Redémarrer Strata sur ce modèle ?' : `Télécharger ${v.download_gb != null ? fmtGb(v.download_gb) + ' Go' : 'le modèle'} puis redémarrer Strata ?` }}
                      </span>
                      <button type="button" @click="use(f, v)" class="mr-2 text-bc-green hover:underline cursor-pointer">Confirmer</button>
                      <button type="button" @click="confirming = null" class="text-bc-text-secondary hover:underline cursor-pointer">Annuler</button>
                    </template>
                    <button
                      v-else-if="!isCurrent(f.id, v) && !v.warnings.some((w) => w.kind === 'unavailable')"
                      type="button"
                      :disabled="waiting || data.running"
                      @click="confirming = key(f.id, v)"
                      class="text-bc-text-secondary hover:text-bc-text-primary hover:underline cursor-pointer disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
                    >
                      Utiliser
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <p v-if="!families.length" class="text-sm text-bc-text-secondary">Aucune variante avec ces filtres.</p>
      </template>
    </template>
  </Modal>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'

const emit = defineEmits(['close'])

const providers = ref([]) // fournisseurs Strata [{ id, name }]
const providerId = ref(null)
const providerName = computed(() => providers.value.find((p) => p.id === providerId.value)?.name ?? 'Strata')

const data = ref(null) // { catalog, running, progress, error, image_version, current, installed }
const loading = ref(true)
const loadError = ref('')
const hideUnavailable = ref(true)
const onlyClean = ref(false)
const confirming = ref(null)

const WARNING_STYLE = {
  slower: { label: 'plus lent', cls: 'border-bc-warning-dark text-bc-warning' },
  no_fit: { label: 'ne tient pas', cls: 'border-bc-danger text-bc-danger' },
  unavailable: { label: 'pas sur cette carte', cls: 'border-bc-border text-bc-text-secondary' },
  other: { label: 'avertissement', cls: 'border-bc-warning-dark text-bc-warning' },
}

const fmtGb = (n) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })
const fmtDate = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
const key = (family, v) => `${family}/${v.model}`
// identifiant d'un modèle installé (`strata models list`) : famille + « - » + variante en minuscules
const isInstalled = (family, v) => data.value?.installed.includes(`${family}-${v.model.toLowerCase()}`) || v.download_gb === 0
const isCurrent = (family, v) => data.value?.current?.family === family && data.value?.current?.model === v.model
const outdated = computed(() => data.value?.catalog && data.value.image_version && data.value.catalog.version !== data.value.image_version)

// familles filtrées ; celle du modèle en service d'abord
const families = computed(() => {
  const list = (data.value?.catalog?.families ?? []).map((f) => ({
    ...f,
    variants: f.variants.filter((v) => (!hideUnavailable.value || !v.warnings.some((w) => w.kind === 'unavailable'))
      && (!onlyClean.value || !v.warnings.length || isCurrent(f.id, v))),
  })).filter((f) => f.variants.length)
  const current = data.value?.current?.family
  return [...list.filter((f) => f.id === current), ...list.filter((f) => f.id !== current)]
})

let poll = null
async function load() {
  try {
    data.value = await $fetch(`/api/providers/${providerId.value}/strata/catalog`)
    loadError.value = ''
  } catch (e) {
    loadError.value = e?.data?.statusMessage ?? 'Impossible de lire le catalogue.'
  }
  // calcul en cours : relire toutes les 3 s
  clearTimeout(poll)
  if (data.value?.running) poll = setTimeout(load, 3000)
}

async function compute() {
  await $fetch(`/api/providers/${providerId.value}/strata/catalog`, { method: 'POST' }).catch(() => {})
  await load()
}

onMounted(async () => {
  providers.value = await $fetch('/api/strata').catch(() => [])
  providerId.value = providers.value[0]?.id ?? null
  if (!providerId.value) {
    loadError.value = 'Aucun fournisseur Strata (Paramétrage → Général).'
    loading.value = false
  }
})
watch(providerId, async (id) => {
  if (!id) return
  loading.value = true
  await load()
  loading.value = false
})
onUnmounted(() => clearTimeout(poll))

const { waiting, lastLine, readyModel, waitReady } = useStrataStatus()
const switching = ref('')
const useError = ref('')
async function use(family, v) {
  confirming.value = null
  useError.value = ''
  switching.value = `${family.title} ${v.model}`
  try {
    await $fetch(`/api/providers/${providerId.value}/strata/use`, { method: 'POST', body: { family: family.id, model: v.model } })
    await waitReady(providerId.value)
    await load()
  } catch (e) {
    useError.value = e?.data?.statusMessage ?? 'Échec du changement de modèle.'
  }
}
</script>
