<template>
  <!-- Modification d'un message envoyé. Entrée envoie, Maj + Entrée passe à la ligne, Échap annule -->
  <div class="w-full max-w-[80%]">
    <textarea
      ref="input"
      v-model="draft"
      rows="1"
      aria-label="Modifier le message"
      @keydown.enter.exact.prevent="submit"
      @keydown.esc.stop="emit('cancel')"
      @input="autoGrow"
      class="max-h-72 w-full resize-none rounded-bc border-2 border-bc-border-strong bg-bc-surface-alt px-3 py-2 text-sm text-bc-text-primary focus:border-bc-orange focus:outline-none"
    />
    <div class="mt-1.5 flex items-center justify-end gap-2">
      <span v-if="sendError" class="mr-auto text-xs text-bc-danger">{{ sendError }}</span>
      <button
        type="button"
        @click="emit('cancel')"
        class="h-8 rounded-bc px-3 text-xs font-semibold text-bc-text-secondary hover:bg-bc-surface-alt hover:text-bc-text-primary cursor-pointer"
      >
        Annuler
      </button>
      <button
        type="button"
        @click="submit"
        :disabled="!canSubmit"
        :title="unchanged ? 'Texte inchangé : utilise « régénérer » pour une autre réponse au même message' : ''"
        class="h-8 rounded-bc border-2 border-bc-border-strong bg-bc-orange px-3 text-xs font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        Envoyer
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'

const props = defineProps({
  content: { type: String, required: true }, // texte d'origine
  locked: { type: Boolean, default: false }, // une réponse est en cours
  sendError: { type: String, default: '' }, // réglage invalide ou modèle absent : envoi bloqué
})
const emit = defineEmits(['cancel', 'submit'])

const draft = ref(props.content)
const input = ref(null)
const unchanged = computed(() => draft.value.trim() === props.content)
const canSubmit = computed(() => !!draft.value.trim() && !unchanged.value && !props.locked && !props.sendError)

function submit() {
  if (canSubmit.value) emit('submit', draft.value)
}

// le champ grandit avec le texte (jusqu'à max-h-72)
function autoGrow() {
  const el = input.value
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + 4}px` // + les bordures (2 × 2 px)
}

onMounted(() => {
  autoGrow()
  input.value.focus()
  input.value.setSelectionRange(draft.value.length, draft.value.length)
})
</script>
