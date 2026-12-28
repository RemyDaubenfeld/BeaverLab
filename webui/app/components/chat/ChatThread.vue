<template>
  <!-- Fil de la conversation : messages (ou invitation quand elle est vide), défilement automatique -->
  <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto px-4 py-4" @scroll="onScroll">
    <div v-if="!conversation.messages.length" class="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-bc-text-secondary">
      <ChatBubbleLeftRightIcon class="h-8 w-8 text-bc-text-muted" />
      <p>Discute avec un modèle installé pour le tester à la main.</p>
      <p class="text-xs">Entrée pour envoyer · Maj + Entrée pour un retour à la ligne</p>
    </div>
    <div v-else class="mx-auto max-w-3xl space-y-5">
      <ChatMessage
        v-for="(message, i) in conversation.messages"
        :key="i"
        :message="message"
        :live="streaming && i === conversation.messages.length - 1"
        :has-raw="!!rawExchange(message)"
        @raw="emit('raw', message)"
      />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { ChatBubbleLeftRightIcon } from '@heroicons/vue/24/outline'

const emit = defineEmits(['raw']) // réponse dont on veut voir la requête brute

const { conversation, streaming, rawExchange } = useChat()
const scroller = ref(null)

// --- Défilement : suit la réponse en cours tant que l'utilisateur est en bas du fil ; s'il remonte lire
// plus haut, on ne le ramène pas de force. Un message envoyé ramène en bas.
let stickToBottom = true
function onScroll() {
  const el = scroller.value
  if (el) stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
}
function scrollToBottom() {
  const el = scroller.value
  if (el && stickToBottom) el.scrollTop = el.scrollHeight
}
const lastMessage = computed(() => {
  const m = conversation.value?.messages.at(-1)
  return m ? `${conversation.value.messages.length}:${m.content.length}:${m.thinking?.length ?? 0}` : ''
})
watch(lastMessage, () => {
  if (conversation.value?.messages.at(-1)?.role === 'user') stickToBottom = true
  nextTick(scrollToBottom)
})
watch(() => conversation.value?.id, () => {
  stickToBottom = true
  nextTick(scrollToBottom)
}, { immediate: true })
</script>
