<template>
  <!-- Saisie : erreur éventuelle, jauge de contexte, message, et les boutons Continuer / Régénérer / Arrêter / Envoyer.
       Entrée envoie, Maj + Entrée passe à la ligne -->
  <div class="border-t border-bc-border px-4 py-3">
    <p v-if="errorMessage" class="mx-auto mb-2 max-w-3xl text-sm text-bc-danger">{{ errorMessage }}</p>
    <ChatContextGauge class="mx-auto mb-2 max-w-3xl" :messages="thread" :system="conversation.system" :draft="draft" :num-ctx="numCtx" />
    <div class="mx-auto flex max-w-3xl items-end gap-2">
      <textarea
        ref="input"
        v-model="draft"
        rows="1"
        :placeholder="conversation.model ? `Message à ${conversation.model}…` : 'Choisis d\'abord un modèle (bouton en haut à droite)'"
        :disabled="!conversation.model"
        @keydown.enter.exact.prevent="submit"
        @input="autoGrow"
        class="max-h-48 min-h-[2.5rem] flex-1 resize-none rounded-bc border-2 border-bc-border-strong bg-bc-surface-alt px-3 py-2 text-sm text-bc-text-primary placeholder:text-bc-text-muted focus:border-bc-orange focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      />
      <button
        v-if="canContinue"
        type="button"
        @click="continueReply({ think: thinkParam })"
        :disabled="!!settingsError"
        title="Prolonger la dernière réponse là où elle s'est arrêtée"
        class="flex h-10 shrink-0 items-center gap-1.5 rounded-bc border-2 border-bc-border-strong bg-bc-surface px-3 text-sm font-semibold text-bc-orange-light shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        <ForwardIcon class="h-4 w-4" />
        Continuer
      </button>
      <button
        v-if="canRegenerate"
        type="button"
        @click="regenerate({ think: thinkParam })"
        :disabled="!!settingsError"
        title="Régénérer la dernière réponse avec le modèle et les réglages actuels (l'ancienne est gardée)"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-orange-light shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        <ArrowPathIcon class="h-4 w-4" />
      </button>
      <button
        v-if="streaming"
        type="button"
        @click="stop"
        class="h-10 shrink-0 rounded-bc border-2 border-bc-border-strong bg-bc-danger px-4 text-sm font-semibold text-bc-paper shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer"
      >
        Arrêter
      </button>
      <button
        v-else
        type="button"
        @click="submit"
        :disabled="!canSend"
        :title="settingsError || ''"
        class="h-10 shrink-0 rounded-bc border-2 border-bc-border-strong bg-bc-orange px-4 text-sm font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        Envoyer
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, nextTick } from 'vue'
import { ArrowPathIcon, ForwardIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  thinkParam: { type: Boolean, default: null }, // réflexion : true/false pour un modèle qui sait réfléchir, null sinon
  settingsError: { type: String, default: '' }, // réglage invalide dans le panneau : envoi bloqué
  numCtx: { type: Number, default: null }, // contexte effectif, pour la jauge
})

const { conversation, thread, streaming, errorMessage, canRegenerate, canContinue, send, regenerate, continueReply, stop } = useChat()

const draft = ref('')
const input = ref(null)
const canSend = computed(() => !!conversation.value?.model && !!draft.value.trim() && !props.settingsError && !streaming.value)

async function submit() {
  if (!canSend.value) return
  const text = draft.value
  draft.value = ''
  await nextTick()
  autoGrow()
  await send(text, { think: props.thinkParam })
  input.value?.focus()
}

// le champ grandit avec le texte (jusqu'à max-h-48)
function autoGrow() {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}
</script>
