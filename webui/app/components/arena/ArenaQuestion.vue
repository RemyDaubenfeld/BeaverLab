<template>
  <!-- Question posée à deux modèles, ou attente de leurs réponses -->
  <div v-if="running" class="max-w-3xl space-y-3 rounded-bc border-2 border-bc-border-strong bg-bc-surface p-4 shadow-bc-hard-sm">
    <p role="status" class="flex items-center gap-2 text-sm text-bc-text-primary">
      <span class="size-2 animate-pulse rounded-full bg-bc-orange" aria-hidden="true" />
      Réponse {{ running.step }} sur 2…
    </p>
    <p class="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm text-bc-text-secondary">{{ running.question }}</p>
    <p class="text-xs text-bc-text-secondary">Les deux s'afficheront ensemble. Tu peux changer de page en attendant.</p>
    <button type="button" class="rounded-bc border-2 border-bc-border-strong bg-bc-surface-alt px-4 py-2 text-sm text-bc-text-primary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-border active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer" @click="emit('stop')">Arrêter</button>
  </div>

  <form v-else class="max-w-3xl space-y-4 rounded-bc border-2 border-bc-border-strong bg-bc-surface p-4 shadow-bc-hard-sm" @submit.prevent="submit">
    <label class="block text-sm text-bc-text-secondary">
      <span class="mb-1.5 block">Ta question</span>
      <textarea v-model="question" rows="6" maxlength="20000" class="w-full rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2 text-sm text-bc-text-primary focus:border-bc-orange focus:outline-none" />
    </label>
    <div class="grid gap-4 sm:grid-cols-2">
      <label v-for="i in [0, 1]" :key="i" class="block min-w-0 text-sm text-bc-text-secondary">
        <span class="mb-1.5 block">{{ i ? 'Second modèle' : 'Premier modèle' }}</span>
        <select v-model="models[i]" class="w-full rounded-bc border border-bc-border bg-bc-surface-alt px-2 py-1.5 font-mono text-xs text-bc-text-primary focus:border-bc-orange focus:outline-none">
          <option :value="null">Au hasard</option>
          <option v-for="m in data?.models ?? []" :key="m.name" :value="m.name" :disabled="m.name === models[1 - i]">{{ m.label }}</option>
        </select>
      </label>
    </div>
    <p v-if="error" class="text-sm text-bc-warning">Liste des modèles illisible : le fournisseur global ne répond pas.</p>
    <label class="flex items-center gap-2 text-sm text-bc-text-secondary">
      <input v-model="think" type="checkbox" class="accent-bc-orange" />
      Réflexion, pour les modèles qui en ont une (plus long)
    </label>
    <button type="submit" :disabled="busy || !question.trim()" class="rounded-bc border-2 border-bc-border-strong bg-bc-orange px-4 py-2 text-sm font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-orange-light active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer disabled:cursor-not-allowed disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none">Lancer le duel</button>
  </form>
</template>

<script setup>
defineProps({
  running: { type: Object, default: null }, // { question, step }
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['ask', 'stop'])

// gardés d'un duel à l'autre : reposer la même question à d'autres modèles ne demande qu'un clic
const question = useState('arena-question', () => '')
const models = useState('arena-models', () => [null, null])
const think = useState('arena-think', () => false)

const { data, error } = useFetch('/api/arena/models', { server: false })

const submit = () => emit('ask', { question: question.value, models: models.value, think: think.value })
</script>
