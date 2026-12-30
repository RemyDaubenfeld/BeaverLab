<template>
  <!-- Un duel : les deux réponses, le vote, puis les noms. Réponses tirées des benchmarks, ou à une question posée ici -->
  <div>
    <fieldset class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-bc-text-secondary">
      <legend class="sr-only">Origine des réponses</legend>
      <label v-for="s in SOURCES" :key="s.id" class="flex cursor-pointer items-center gap-1.5 has-checked:text-bc-text-primary">
        <input type="radio" name="arena-source" :value="s.id" :checked="source === s.id" :disabled="loading" class="accent-bc-orange" @change="open(s.id)" />
        {{ s.label }}
      </label>
    </fieldset>
    <p v-if="error" role="alert" class="mb-4 rounded-bc border border-bc-danger-dark bg-bc-danger-tint px-3 py-2 text-sm text-bc-danger">{{ error }}</p>
    <ArenaQuestion v-if="source === 'question' && !duel" :running="running" :busy="loading" @ask="ask" @stop="drop" />
    <p v-else-if="loading && !duel" class="text-sm text-bc-text-secondary">Tirage d'un duel…</p>

    <div v-else-if="!duel && !error" class="max-w-2xl space-y-2 text-sm text-bc-text-secondary">
      <p class="text-bc-text-primary">Plus aucun duel à proposer.</p>
      <p>L'Arena oppose les réponses de tes benchmarks. Il lui faut au moins deux modèles qui ont passé les mêmes tests notés par le juge, avec les mêmes réglages, depuis le 30/12 (les runs plus anciens n'ont pas gardé les réponses entières).</p>
      <NuxtLink to="/benchmark" class="inline-block rounded-md font-semibold text-bc-orange-light hover:underline">Lancer un benchmark</NuxtLink>
    </div>

    <template v-else-if="duel">
      <div class="sticky top-0 z-10 -mx-1 mb-4 flex flex-wrap items-center gap-3 bg-bc-bg px-1 py-2">
        <template v-if="!duel.vote">
          <span class="text-sm text-bc-text-secondary">Quelle réponse préfères-tu ?</span>
          <button v-for="v in VOTES" :key="v.id" type="button" :aria-label="v.id === 'a' || v.id === 'b' ? `Réponse ${v.label}` : undefined" :disabled="loading" class="rounded-bc border-2 border-bc-border-strong bg-bc-surface-alt px-4 py-2 text-sm text-bc-text-primary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-border active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer disabled:cursor-not-allowed disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none" @click="vote(v.id)">{{ v.label }}</button>
          <button type="button" :disabled="loading" class="rounded-md text-sm text-bc-text-secondary hover:text-bc-text-primary hover:underline cursor-pointer disabled:cursor-not-allowed disabled:text-bc-text-muted" @click="source === 'question' ? drop() : draw(duel.id)">{{ source === 'question' ? 'Abandonner' : 'Passer' }}</button>
        </template>
        <template v-else>
          <p role="status" class="text-sm text-bc-text-primary"><template v-if="duel.vote === 'a' || duel.vote === 'b'">Préféré : <span class="break-all font-mono">{{ arenaModelName(duel[duel.vote]) }}</span></template><template v-else>{{ duel.vote === 'tie' ? 'Égalité' : 'Aucune des deux' }}</template><span v-if="judgeLine" class="text-bc-text-secondary"> · {{ judgeLine }}</span></p>
          <button ref="nextButton" type="button" :disabled="loading" class="rounded-bc border-2 border-bc-border-strong bg-bc-orange px-4 py-2 text-sm font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-orange-light active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer disabled:cursor-not-allowed disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none" @click="source === 'question' ? (duel = null) : draw()">{{ source === 'question' ? 'Autre question' : 'Duel suivant' }}</button>
        </template>
      </div>
      <ArenaReplies :key="duel.id" :duel="duel" />
    </template>
  </div>
</template>

<script setup>
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { judgeAgrees } from '#shared/arena'

const SOURCES = [
  { id: 'benchmark', label: 'Réponses de tes benchmarks' },
  { id: 'question', label: 'Ta propre question' },
]
const VOTES = [
  { id: 'a', label: 'A' },
  { id: 'b', label: 'B' },
  { id: 'tie', label: 'Égalité' },
  { id: 'none', label: 'Aucune des deux' },
]

const source = ref('benchmark')
const duel = ref(null)
const running = ref(null) // { question, step } pendant que les modèles répondent
const loading = ref(false)
const error = ref('')
const nextButton = ref(null)

const judgeLine = computed(() => {
  const agrees = judgeAgrees(duel.value)
  return agrees === null ? '' : agrees ? 'le juge préférait la même' : 'le juge préférait l\'autre'
})

async function call(request) {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    await request()
  } catch (e) {
    error.value = e?.data?.statusMessage ?? 'Le serveur ne répond pas'
  } finally {
    loading.value = false
  }
}

// skip : id du duel à passer
const draw = (skip) => call(async () => {
  duel.value = (await $fetch('/api/arena/duels/next', { method: 'POST', body: { skip } })).duel
})

async function vote(choice) {
  await call(async () => {
    duel.value = await $fetch(`/api/arena/duels/${duel.value.id}/vote`, { method: 'POST', body: { vote: choice } })
  })
  await nextTick()
  nextButton.value?.focus() // Entrée enchaîne sur le duel suivant
}

// --- Ta propre question : la génération vit côté serveur, on relit son état tant qu'elle tourne ---
let timer = null
let stopping = false
async function readState() {
  clearTimeout(timer)
  const state = await $fetch('/api/arena/question')
  if (source.value !== 'question' || stopping) return // choix changé, page quittée ou arrêt demandé pendant la lecture
  running.value = state.running
  if (state.error) error.value = state.error
  if (state.duel) duel.value = state.duel
  if (state.running) timer = setTimeout(poll, 1500)
}
// hors de call() : une relecture ne doit pas bloquer « Arrêter » ; serveur muet un instant : on réessaie
async function poll() {
  try {
    await readState()
  } catch {
    if (running.value) timer = setTimeout(poll, 5000)
  }
}
const ask = (body) => call(async () => {
  await $fetch('/api/arena/question', { method: 'POST', body })
  await readState()
})
async function drop() {
  stopping = true
  clearTimeout(timer)
  await call(async () => {
    await $fetch('/api/arena/question', { method: 'DELETE' })
    duel.value = null
    running.value = null
  })
  stopping = false
  if (running.value) poll() // arrêt refusé : on continue à suivre
}

async function open(id) {
  clearTimeout(timer)
  source.value = id
  duel.value = null
  if (id === 'question') await call(readState)
  else await draw()
}

// une question en cours ou en attente de vote passe avant un nouveau tirage
onMounted(async () => {
  const state = await $fetch('/api/arena/question').catch(() => null)
  await open(state?.running || state?.duel ? 'question' : 'benchmark')
})
onUnmounted(() => {
  stopping = true
  clearTimeout(timer)
})
</script>
