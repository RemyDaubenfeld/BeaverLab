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
        :send-error="sendError"
        :data-message="message.id"
        class="scroll-mt-3"
        :class="highlighted === message.id ? 'rounded-bc outline-2 outline-offset-4 outline-bc-orange' : ''"
        @regenerate="regenerate({ think: thinkParam, id: message.id })"
        @edit="(text) => editMessage(message.id, text, { think: thinkParam })"
        @select-variant="showVariant"
        @delete-variant="removeVariant(message.id)"
        @raw="emit('raw', message)"
        @to-test="emit('to-test', message)"
      />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { ChatBubbleLeftRightIcon } from '@heroicons/vue/24/outline'

const emit = defineEmits(['raw', 'to-test']) // réponse : voir sa requête brute, en faire un test du benchmark

const props = defineProps({
  thinkParam: { type: Boolean, default: null }, // réflexion : true/false pour un modèle qui sait réfléchir, null sinon
  settingsError: { type: String, default: '' }, // réglage invalide dans le panneau : « régénérer » et « modifier » bloqués
})

const { conversation, thread, streaming, rawExchange, foundMessage, regenerate, editMessage, selectVariant, deleteVariant } = useChat()
const sendError = computed(() => props.settingsError || (conversation.value?.model ? '' : 'Choisis d\'abord un modèle'))
const scroller = ref(null)

// --- Défilement : suit la réponse en cours tant que l'utilisateur est en bas du fil ; s'il remonte lire
// plus haut, on ne le ramène pas de force. Une nouvelle génération ramène en bas.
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
  nextTick(scrollToBottom)
})
watch(streaming, (now) => {
  if (now) stickToBottom = true
}, { flush: 'sync' }) // avant le premier défilement
// --- Variantes : messages de même parent, dans l'ordre d'ajout
const variantsByParent = computed(() => Map.groupBy(conversation.value?.messages ?? [], (m) => m.parent))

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

// Supprime une variante : sa voisine prend sa place, sans sauter en bas du fil, et reçoit le focus du clavier
async function removeVariant(id) {
  stickToBottom = false
  const shown = deleteVariant(id)
  if (!shown) return
  await nextTick()
  const message = scroller.value?.querySelector(`[data-message="${shown}"]`)
  const button = message?.querySelector('[data-variant]:not(:disabled)') ?? message?.querySelector('button:not(:disabled)')
  button?.focus({ preventScroll: true })
}

// Conversation ouverte : en bas du fil, ou sur le message trouvé par la recherche (entouré un instant)
const highlighted = ref(null)
watch(conversation, async () => {
  const target = foundMessage.value
  foundMessage.value = null
  stickToBottom = !target
  await nextTick()
  if (!target) return scrollToBottom()
  scroller.value?.querySelector(`[data-message="${target}"]`)?.scrollIntoView({ block: 'start' })
  highlighted.value = target
  setTimeout(() => { if (highlighted.value === target) highlighted.value = null }, 2500)
}, { immediate: true })
</script>
