<template>
  <div class="space-y-3">
    <p v-if="message || error" role="alert" class="rounded-bc border border-bc-danger-dark bg-bc-danger-tint px-3 py-2 text-sm text-bc-danger">{{ message || 'Historique illisible' }}</p>
    <p v-else-if="!data" class="text-sm text-bc-text-secondary">Chargement…</p>
    <p v-if="data && !data.duels.length" class="text-sm text-bc-text-secondary">Aucun duel voté pour l'instant.</p>

    <article v-for="d in data?.duels ?? []" :key="d.id" class="rounded-bc border-2 border-bc-border-strong bg-bc-surface p-3 shadow-bc-hard-sm">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" class="flex min-w-0 grow items-center gap-2 rounded-md text-left text-sm cursor-pointer" :aria-expanded="opened?.id === d.id" @click="toggle(d.id)">
          <ChevronDownIcon class="size-4 shrink-0 text-bc-text-muted transition-transform" :class="opened?.id === d.id ? 'rotate-180' : ''" />
          <span class="min-w-0">
            <span class="block text-bc-text-primary">{{ d.test.label }}</span>
            <span class="block break-all font-mono text-xs text-bc-text-secondary">{{ arenaModelName(d.a) }} / {{ arenaModelName(d.b) }}</span>
          </span>
        </button>
        <span class="break-all text-xs text-bc-text-primary"><template v-if="d.vote === 'a' || d.vote === 'b'">Préféré : <span class="break-all font-mono">{{ arenaModelName(d[d.vote]) }}</span></template><template v-else>{{ d.vote === 'tie' ? 'Égalité' : 'Aucune des deux' }}</template></span>
        <time :datetime="d.voted_at" class="font-mono text-xs text-bc-text-secondary">{{ formatDate(d.voted_at) }}</time>
        <!-- deux clics : le vote est perdu -->
        <button type="button" class="rounded-md px-1 py-0.5 text-xs cursor-pointer" :class="confirming === d.id ? 'bg-bc-danger text-bc-paper' : 'text-bc-text-secondary hover:text-bc-danger'" :title="d.source === 'question' ? 'Supprime ce duel et ses deux réponses' : 'Le duel pourra être proposé de nouveau'" @click="cancelVote(d.id)" @blur="confirming = null">
          {{ confirming === d.id ? 'Confirmer' : 'Annuler le vote' }}
        </button>
      </div>
      <ArenaReplies v-if="opened?.id === d.id" :duel="opened" class="mt-3" />
    </article>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { ChevronDownIcon } from '@heroicons/vue/24/outline'

const { data, error, refresh } = useFetch('/api/arena', { server: false })
const opened = ref(null)
const confirming = ref(null)
const message = ref('')

const formatDate = (iso) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

async function attempt(work) {
  message.value = ''
  try {
    await work()
  } catch (e) {
    message.value = e?.data?.statusMessage ?? 'Le serveur ne répond pas'
  }
}

async function toggle(id) {
  if (opened.value?.id === id) opened.value = null
  else await attempt(async () => { opened.value = await $fetch(`/api/arena/duels/${id}`) })
}

async function cancelVote(id) {
  if (confirming.value !== id) {
    confirming.value = id
    return
  }
  confirming.value = null
  await attempt(async () => {
    await $fetch(`/api/arena/duels/${id}`, { method: 'DELETE' })
    if (opened.value?.id === id) opened.value = null
    await refresh()
  })
}
</script>
