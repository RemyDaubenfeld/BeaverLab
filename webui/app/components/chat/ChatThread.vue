<template>
  <!-- Fil de la conversation : messages (ou invitation quand elle est vide), défilement automatique -->
  <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto px-4 py-4" @scroll="onScroll">
    <div v-if="!thread.length" class="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-bc-text-secondary">
      <ChatBubbleLeftRightIcon class="h-8 w-8 text-bc-text-muted" />
      <p>Discute avec un modèle installé pour le tester à la main.</p>
      <p class="text-xs">Entrée pour envoyer · Maj + Entrée pour un retour à la ligne</p>
    </div>
    <div v-else class="mx-auto max-w-3xl space-y-5">
      <ChatMessage
        v-for="(message, i) in thread"
        :key="message.id"
        :message="message"
        :live="streaming && i === thread.length - 1"
        :has-raw="!!rawExchange(message)"
        :variants="variantsByParent.get(message.parent)"
        :locked="streaming"
        :regenerate-error="settingsError"
        :data-message="message.id"
        @regenerate="regenerateReply(message.id)"
        @select-variant="showVariant"
        @raw="emit('raw', message)"
      />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { ChatBubbleLeftRightIcon } from '@heroicons/vue/24/outline'

const emit = defineEmits(['raw']) // réponse dont on veut voir la requête brute

const props = defineProps({
  thinkParam: { type: Boolean, default: null }, // réflexion : true/false pour un modèle qui sait réfléchir, null sinon
  settingsError: { type: String, default: '' }, // réglage invalide dans le panneau : « régénérer » bloqué
})

const { conversation, thread, streaming, rawExchange, regenerate, selectVariant } = useChat()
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
  const m = thread.value.at(-1)
  return m ? `${thread.value.length}:${m.content.length}:${m.thinking?.length ?? 0}` : ''
})
watch(lastMessage, () => {
  if (thread.value.at(-1)?.role === 'user') stickToBottom = true
  nextTick(scrollToBottom)
})
// --- Variantes : messages de même parent, dans l'ordre d'ajout
const variantsByParent = computed(() => Map.groupBy(conversation.value?.messages ?? [], (m) => m.parent))

function regenerateReply(id) {
  stickToBottom = true // la nouvelle réponse devient la fin du fil
  regenerate({ think: props.thinkParam, id })
}

// Change de variante sans sauter en bas : les boutons ‹ › restent sous la souris, même si les deux réponses n'ont
// pas la même longueur, et gardent le focus du clavier (le message affiché est un autre composant)
async function showVariant(id, side) {
  const buttonOf = (messageId) => {
    const message = scroller.value?.querySelector(`[data-message="${messageId}"]`)
    return message?.querySelector(`[data-variant="${side}"]:not(:disabled)`) ?? message?.querySelector('[data-variant]:not(:disabled)')
  }
  const before = document.activeElement?.closest('[data-variant]')?.getBoundingClientRect().top
  stickToBottom = false
  selectVariant(id)
  await nextTick()
  const button = buttonOf(id)
  if (!button) return
  button.focus({ preventScroll: true })
  if (before !== undefined) scroller.value.scrollTop += button.getBoundingClientRect().top - before
}

watch(() => conversation.value?.id, () => {
  stickToBottom = true
  nextTick(scrollToBottom)
}, { immediate: true })
</script>
