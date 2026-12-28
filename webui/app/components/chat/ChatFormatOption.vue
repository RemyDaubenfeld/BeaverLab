<template>
  <!-- Sortie structurée : texte libre (null), JSON ('json') ou JSON conforme à un schéma (objet).
       Monté avec :key = la conversation : le schéma affiché est relu à l'ouverture d'une autre conversation -->
  <div>
    <label for="chat-format" class="mb-1 block w-fit cursor-help text-xs text-bc-text-secondary underline decoration-bc-text-muted decoration-dotted underline-offset-2" :title="FORMAT_TOOLTIP">Sortie structurée</label>
    <select
      id="chat-format"
      :value="mode"
      :disabled="disabled"
      @change="setMode($event.target.value)"
      class="w-full rounded-bc border border-bc-border bg-bc-surface-alt px-2 py-1 text-xs text-bc-text-primary focus:border-bc-orange focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      <option value="text">Texte libre</option>
      <option value="json">JSON</option>
      <option value="schema">JSON conforme à un schéma</option>
    </select>
    <textarea
      v-if="mode === 'schema'"
      v-model="schemaText"
      rows="6"
      :disabled="disabled"
      spellcheck="false"
      @input="applySchema"
      aria-label="Schéma JSON de la réponse"
      class="mt-1.5 w-full resize-y rounded-bc border bg-bc-surface-alt px-2 py-1 font-mono text-[11px] text-bc-text-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      :class="schemaError ? 'border-bc-danger' : 'border-bc-border focus:border-bc-orange'"
    />
    <p v-if="schemaError" class="mt-1 text-xs text-bc-danger">{{ schemaError }}</p>
    <p v-else-if="mode !== 'text'" class="mt-1 text-xs leading-relaxed text-bc-text-secondary">
      Pense à demander du JSON dans ton message : la contrainte garantit la forme, pas le contenu.
    </p>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { FORMAT_TOOLTIP, EXAMPLE_SCHEMA } from '#shared/chatOptions'

// `options` : réglages de la conversation, modifiés directement. Un schéma en cours de saisie et invalide n'est
// pas dans les réglages (format reste null) : son erreur remonte au panneau (v-model:error), qui bloque l'envoi.
const props = defineProps({
  options: { type: Object, required: true },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['update:error'])

const schemaDraftActive = ref(false) // mode schéma choisi mais schéma pas encore valide
const schemaText = ref(props.options.format && props.options.format !== 'json' ? JSON.stringify(props.options.format, null, 2) : '')
const schemaError = ref('')
watch(schemaError, (e) => emit('update:error', e), { immediate: true })

const mode = computed(() => {
  const f = props.options.format
  return f === null ? (schemaDraftActive.value ? 'schema' : 'text') : f === 'json' ? 'json' : 'schema'
})

function setMode(value) {
  schemaError.value = ''
  schemaDraftActive.value = value === 'schema'
  if (value === 'text') props.options.format = null
  else if (value === 'json') props.options.format = 'json'
  else {
    if (!schemaText.value.trim()) schemaText.value = JSON.stringify(EXAMPLE_SCHEMA, null, 2)
    applySchema()
  }
}

function applySchema() {
  try {
    const parsed = JSON.parse(schemaText.value)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Le schéma doit être un objet JSON')
    props.options.format = parsed
    schemaError.value = ''
  } catch (e) {
    // schéma invalide : pas envoyé (le précédent valide non plus), l'envoi est bloqué par le panneau
    props.options.format = null
    schemaError.value = e instanceof SyntaxError ? 'JSON invalide' : e.message
  }
}
</script>
