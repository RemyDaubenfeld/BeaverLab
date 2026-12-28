<template>
  <Modal @close="emit('close')">
    <template #header>Modèles chargés en mémoire</template>

    <p v-if="loadedModels.length === 0" class="text-sm text-bc-text-secondary">Aucun modèle chargé.</p>

    <ul v-else class="space-y-2">
      <li
        v-for="m in loadedModels"
        :key="`${m.provider}/${m.name}`"
        class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2 text-sm"
      >
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <span
              v-if="severalProviders"
              class="mr-2 rounded-md border border-bc-border px-1.5 py-0.5 text-xs text-bc-text-secondary"
            >{{ m.provider_name }}</span>
            <span class="font-mono font-medium text-bc-text-primary">{{ m.name }}</span>
            <span class="ml-2 text-xs text-bc-text-secondary">{{ memoryLabel(m) }}</span>
          </div>
          <!-- compatible OpenAI sans déchargement (unloadable: false ; Strata en a un) : pas de bouton -->
          <button
            v-if="m.unloadable !== false"
            @click="unload(m)"
            :disabled="isBusy(m) || isExpired(m)"
            class="shrink-0 px-2.5 py-1 text-xs rounded-bc border-2 border-bc-border-strong shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none bg-bc-danger text-bc-paper disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:border-bc-border disabled:shadow-none disabled:cursor-not-allowed"
          >
            {{ isBusy(m) && busyAction === 'unload' ? 'Déchargement…' : 'Décharger' }}
          </button>
        </div>

        <!-- Ollama : compte à rebours et « garder chargé » (keep_alive) -->
        <div v-if="m.provider === 'ollama'" class="flex flex-wrap items-center gap-2 mt-1.5 text-xs">
          <span class="text-bc-text-secondary">Déchargement dans</span>
          <span
            class="font-mono"
            :class="remaining(m.expires_at).unlimited ? 'text-bc-green' : 'text-bc-text-primary'"
          >
            {{ remaining(m.expires_at).text }}
          </span>
          <span class="ml-auto text-bc-text-secondary" :title="keepAliveHint">Garder chargé :</span>
          <button
            v-for="opt in keepAliveOptions"
            :key="opt.value"
            @click="keepAlive(m, opt.value)"
            :disabled="isBusy(m) || isExpired(m)"
            :title="keepAliveHint"
            class="px-1.5 py-0.5 rounded-md border border-bc-border font-mono text-bc-text-secondary hover:border-bc-orange hover:text-bc-orange-light disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {{ opt.label }}
          </button>
        </div>
        <!-- autres fournisseurs : pas d'expiration (llama-server garde un modèle tant qu'on ne le décharge pas,
             ou qu'il n'en charge pas un autre au-delà de sa limite de modèles chargés en même temps) -->
        <p v-else class="mt-1.5 text-xs text-bc-text-secondary">
          {{ m.status === 'loading' ? 'Chargement en cours…'
            : m.unloadable === false ? 'Reste chargé tant que le serveur tourne (pas de déchargement par son API)'
            : m.provider !== 'ollama' && m.unloadable === true ? 'Reste chargé jusqu\'à ce qu\'on le décharge (rechargé à la requête suivante)'
            : 'Reste chargé jusqu\'à ce qu\'on le décharge' }}
        </p>
      </li>
    </ul>

    <p v-if="loadedErrors.length" class="mt-3 text-sm text-bc-warning">
      Ne répond pas : {{ loadedErrors.map((e) => e.provider_name).join(', ') }} — ses modèles en charge ne sont pas listés.
    </p>
    <p v-if="loadedModels.some((m) => m.provider === 'ollama')" class="mt-3 text-xs text-bc-text-secondary">{{ keepAliveHint }}</p>
    <p v-if="actionError" class="mt-3 text-sm text-bc-danger">{{ actionError }}</p>
  </Modal>
</template>

<script setup>
import Modal from '~/components/Modal.vue'

const emit = defineEmits(['close'])

const { loadedModels, loadedErrors, refresh } = useModels()
const { remaining } = useKeepAlive()

const keepAliveOptions = [
  { label: '30 min', value: '30m' },
  { label: '1 h', value: '1h' },
  { label: '4 h', value: '4h' },
  { label: '∞', value: -1 },
]
const keepAliveHint = 'La durée repart de zéro à chaque utilisation du modèle (chat, benchmark…), avec le délai par défaut d\'Ollama : « garder chargé » vaut jusqu\'à la prochaine requête.'

// modèle en cours d'action : clé « fournisseur/nom » (le même nom peut exister chez deux fournisseurs)
const busyKey = ref(null)
const busyAction = ref(null) // 'unload' | 'keep'
const actionError = ref('')

const keyOf = (m) => `${m.provider}/${m.name}`
const isBusy = (m) => busyKey.value === keyOf(m)
const isExpired = (m) => m.provider === 'ollama' && remaining(m.expires_at).expired
// badge du fournisseur seulement quand il y a de quoi les distinguer
const severalProviders = computed(() => loadedModels.value.some((m) => m.provider !== 'ollama'))

function memoryLabel(m) {
  if (m.size_vram == null) return ''           // inconnu (pas de nvidia-smi)
  return m.size_vram > 0 ? `${formatSize(m.size_vram)} VRAM` : 'CPU'
}

async function run(m, action, request) {
  busyKey.value = keyOf(m)
  busyAction.value = action
  actionError.value = ''
  try {
    await request()
    await refresh()
  } catch (e) {
    actionError.value = e.data?.statusMessage ?? 'Erreur lors de l\'opération'
  } finally {
    busyKey.value = null
    busyAction.value = null
  }
}

const unload = (m) => run(m, 'unload', () => $fetch('/api/model/unload', { method: 'POST', body: { name: m.name, provider: m.provider } }))
const keepAlive = (m, value) => run(m, 'keep', () => $fetch('/api/model/keep-alive', { method: 'POST', body: { name: m.name, keep_alive: value } }))

function formatSize(bytes) {
  const go = bytes / 1024 ** 3
  return `${go.toFixed(1)} Go`
}
</script>
