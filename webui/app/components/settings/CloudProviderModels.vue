<template>
  <!-- Service en ligne : quels modèles proposer (chat, onglet Tests) et ce qu'ils savent faire. L'API OpenAI liste les
       modèles sans leurs capacités : elles se déclarent ici. Indices du service (OpenRouter : prix, outils, images)
       affichés à côté, jamais appliqués d'office sauf en cochant un modèle. -->
  <div>
    <p v-if="!config.reachable" class="mb-3 text-sm text-bc-danger">
      Le service ne répond pas (ou refuse la clé API) : impossible de lister ses modèles.
      <template v-if="chosenCount">Les {{ chosenCount }} modèles déjà choisis restent proposés.</template>
    </p>

    <template v-else>
      <div class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div class="relative w-full max-w-xs">
          <MagnifyingGlassIcon class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-bc-text-muted" />
          <input
            v-model="search"
            type="text"
            placeholder="Rechercher un modèle…"
            aria-label="Rechercher un modèle"
            class="w-full pl-8 pr-2 py-1.5 text-sm rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-primary placeholder:text-bc-text-muted focus:outline-none focus:border-bc-orange"
          />
        </div>
        <label v-if="hasPrices" class="flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
          <input v-model="freeOnly" type="checkbox" class="accent-bc-orange" />
          Gratuits seulement ({{ freeCount }})
        </label>
        <label class="flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
          <input v-model="chosenOnly" type="checkbox" class="accent-bc-orange" />
          Choisis seulement ({{ chosenCount }})
        </label>
        <span class="ml-auto text-xs text-bc-text-secondary">{{ config.available.length }} modèles listés par le service</span>
      </div>

      <p v-if="!hasPrices" class="mb-2 text-xs text-bc-text-secondary">
        Ce service ne donne pas ses prix dans <span class="font-mono">/models</span> : vérifier sur son site quels modèles sont gratuits.
      </p>

      <div class="mb-2 max-h-[55vh] overflow-y-auto rounded-bc border border-bc-border">
        <table class="w-full text-sm border-collapse">
          <thead class="sticky top-0 bg-bc-surface">
            <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
              <th class="py-1.5 px-3 font-medium">Proposer</th>
              <th class="py-1.5 px-3 font-medium">Modèle</th>
              <th class="py-1.5 px-3 font-medium">Contexte</th>
              <th v-for="c in CAPABILITIES" :key="c.id" class="py-1.5 px-3 font-medium" :title="c.help">{{ c.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!rows.length">
              <td colspan="5" class="py-3 px-3 text-xs text-bc-text-secondary">Aucun modèle ne correspond.</td>
            </tr>
            <tr
              v-for="m in rows"
              :key="m.id"
              class="border-b border-bc-border last:border-b-0"
              :class="chosen.has(m.id) ? 'bg-bc-orange-tint' : ''"
            >
              <td class="py-1 px-3">
                <input type="checkbox" class="accent-bc-orange" :checked="chosen.has(m.id)" :aria-label="`Proposer ${m.id}`" @change="toggle(m)" />
              </td>
              <td class="py-1 px-3 font-mono text-xs text-bc-text-primary break-all">
                {{ m.id }}
                <span v-if="m.free === true" class="ml-1 rounded-bc border border-bc-green-dark px-1.5 font-sans text-[11px] text-bc-green">gratuit</span>
                <span v-else-if="m.free === false" class="ml-1 rounded-bc border border-bc-border px-1.5 font-sans text-[11px] text-bc-text-secondary">payant</span>
                <span v-if="m.missing" class="ml-1 font-sans text-[11px] text-bc-warning" title="Choisi auparavant, mais le service ne le liste plus">plus listé</span>
              </td>
              <td class="py-1 px-3 font-mono text-xs text-bc-text-secondary whitespace-nowrap">{{ m.context ? m.context.toLocaleString('fr-FR') : '?' }}</td>
              <td v-for="c in CAPABILITIES" :key="c.id" class="py-1 px-3 text-xs whitespace-nowrap">
                <label class="inline-flex items-center gap-1 cursor-pointer select-none" :class="chosen.has(m.id) ? 'text-bc-text-secondary' : 'text-bc-text-muted'">
                  <input
                    type="checkbox"
                    class="accent-bc-orange"
                    :checked="chosen.get(m.id)?.includes(c.id) ?? false"
                    :disabled="!chosen.has(m.id)"
                    :aria-label="`${c.label} pour ${m.id}`"
                    @change="toggleCap(m.id, c.id)"
                  />
                  <span v-if="m.hints.includes(c.id)" title="Annoncé par le service">annoncé</span>
                </label>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <div class="mb-3 flex flex-wrap items-center gap-3">
      <button
        type="button"
        @click="save"
        :disabled="saving || !dirty"
        class="px-3 py-1.5 text-sm rounded-bc border-2 border-bc-border-strong bg-bc-orange font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        {{ saving ? 'Enregistrement…' : 'Enregistrer le choix' }}
      </button>
      <span v-if="dirty" class="text-xs text-bc-warning">Modifications non enregistrées</span>
      <span v-else-if="savedOk" class="text-xs text-bc-green">Enregistré</span>
      <span v-if="saveError" class="text-xs text-bc-danger">{{ saveError }}</span>
    </div>

    <p class="text-xs leading-relaxed text-bc-text-secondary">
      Seuls les modèles cochés sont proposés dans la page WebUI et l'onglet Tests ; sans aucun modèle coché, tous ceux du
      service le sont, en texte seul. Les capacités décident des tests passés : sans « Outils », les tests d'appel d'outils
      sont écartés ; sans « Vision », ceux sur images. La réflexion ne se déclare pas : l'API OpenAI n'a pas d'interrupteur
      commun pour la couper, et ses tests la passent activée puis coupée. Une offre gratuite a des quotas : un benchmark
      complet peut les atteindre (le test est alors en erreur, relançable plus tard depuis l'onglet Runs).
    </p>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { MagnifyingGlassIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  provider: { type: Object, required: true }, // fournisseur enregistré de l'onglet
  config: { type: Object, required: true }, // GET /api/providers/<id>/config → config (available : liste du service, chosen : choix enregistré)
})

const CAPABILITIES = [
  { id: 'tools', label: 'Outils', help: 'Appels d\'outils (function calling) : tests de la catégorie « Appel d\'outils »' },
  { id: 'vision', label: 'Vision', help: 'Images en entrée : tests de la catégorie « Vision »' },
]

// choix courant : id → capacités déclarées. Une Map remplacée à chaque changement (pas modifiée sur place) : Vue
// suit alors chosen.has()/get() du template sans dépendre de la réactivité des Map.
const initial = new Map((props.config.chosen ?? []).map((m) => [m.id, [...m.capabilities]]))
const chosen = ref(new Map(initial))
const savedState = ref(JSON.stringify([...initial]))
const dirty = computed(() => JSON.stringify([...chosen.value]) !== savedState.value)
const chosenCount = computed(() => chosen.value.size)

const search = ref('')
const hasPrices = computed(() => props.config.available.some((m) => m.free !== null))
const freeCount = computed(() => props.config.available.filter((m) => m.free).length)
// règle de l'utilisateur : modèles gratuits seulement — filtre actif d'office quand le service donne ses prix
const freeOnly = ref(hasPrices.value)
const chosenOnly = ref(false)

// liste du service + modèles choisis qu'il ne liste plus (offre retirée) : visibles pour pouvoir les décocher
const allModels = computed(() => {
  const listed = new Set(props.config.available.map((m) => m.id))
  const missing = [...chosen.value.keys()].filter((id) => !listed.has(id))
    .map((id) => ({ id, context: null, free: null, hints: [], missing: true }))
  return [...missing, ...props.config.available]
})

const rows = computed(() => {
  const q = search.value.trim().toLowerCase()
  return allModels.value.filter((m) =>
    (!q || m.id.toLowerCase().includes(q))
    && (!chosenOnly.value || chosen.value.has(m.id))
    // gratuits seulement = gratuit CONNU : un prix inconnu (Sandbase ne donne pas ses prix, seul « :free » les signale)
    // n'est pas une preuve de gratuité. Un modèle choisi reste visible même s'il ne l'est pas : on doit pouvoir le décocher
    && (!freeOnly.value || m.free === true || chosen.value.has(m.id)))
})

function toggle(m) {
  const next = new Map(chosen.value)
  // coché : capacités annoncées par le service pré-cochées (à corriger au besoin)
  if (next.has(m.id)) next.delete(m.id)
  else next.set(m.id, CAPABILITIES.map((c) => c.id).filter((c) => m.hints.includes(c)))
  chosen.value = next
}

function toggleCap(id, cap) {
  const next = new Map(chosen.value)
  const caps = next.get(id) ?? []
  next.set(id, caps.includes(cap) ? caps.filter((c) => c !== cap) : CAPABILITIES.map((c) => c.id).filter((c) => c === cap || caps.includes(c)))
  chosen.value = next
}

const saving = ref(false)
const savedOk = ref(false)
const saveError = ref('')

async function save() {
  saving.value = true
  saveError.value = ''
  savedOk.value = false
  try {
    const models = [...chosen.value].map(([id, capabilities]) => ({ id, capabilities }))
    await $fetch(`/api/providers/${props.provider.id}/models`, { method: 'PUT', body: { models } })
    savedState.value = JSON.stringify([...chosen.value])
    savedOk.value = true
  } catch (e) {
    saveError.value = e?.data?.statusMessage ?? 'Échec de l\'enregistrement'
  } finally {
    saving.value = false
  }
}
</script>
