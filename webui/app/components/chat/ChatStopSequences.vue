<template>
  <!-- Séquences d'arrêt : une par ligne dans le champ, un tableau dans les réglages ; null = valeur du modèle.
       Monté avec :key = la conversation : le texte est relu à l'ouverture d'une autre conversation -->
  <div>
    <div class="mb-1 flex items-center justify-between gap-2">
      <label for="chat-stop" class="cursor-help text-xs text-bc-text-secondary underline decoration-bc-text-muted decoration-dotted underline-offset-2" :title="tooltip">Séquences d'arrêt</label>
      <label class="flex cursor-pointer select-none items-center gap-1.5 text-xs text-bc-text-secondary">
        <input type="checkbox" class="accent-bc-orange" :disabled="disabled" :checked="options.stop === null" @change="toggle($event.target.checked)" />
        valeur du modèle
      </label>
    </div>
    <textarea
      id="chat-stop"
      v-model="text"
      rows="2"
      :disabled="disabled || options.stop === null"
      :placeholder="placeholder"
      @input="apply"
      class="w-full resize-y rounded-bc border border-bc-border bg-bc-surface-alt px-2 py-1 font-mono text-xs text-bc-text-primary focus:border-bc-orange focus:outline-none disabled:cursor-not-allowed"
      :class="[options.stop === null ? 'placeholder:text-bc-text-secondary' : 'placeholder:text-bc-text-muted', disabled ? 'opacity-50' : '']"
    />
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { STOP_MAX_COUNT, STOP_MAX_LENGTH } from '#shared/chatOptions'

// `options` : réglages de la conversation, modifiés directement (comme ChatNumberOption)
const props = defineProps({
  options: { type: Object, required: true },
  disabled: { type: Boolean, default: false },
  modelStops: { type: Array, default: () => [] }, // séquences du modelfile ou du preset
  engineName: { type: String, default: 'Ollama' }, // « Ollama » ou « llama.cpp »
  modelSource: { type: String, default: 'modelfile' }, // « modelfile » ou « preset »
})

const text = ref((props.options.stop ?? []).join('\n'))
function apply() {
  props.options.stop = text.value.split('\n').filter((s) => s.length > 0)
}
function toggle(useModel) {
  props.options.stop = useModel ? null : []
  if (!useModel) text.value = ''
}

const placeholder = computed(() =>
  props.options.stop === null
    ? (props.modelStops.length ? `valeur du modèle : ${props.modelStops.join(', ')}` : 'valeur du modèle : aucune')
    : 'une séquence par ligne'
)
const tooltip = computed(() => [
  'La génération s\'arrête dès que l\'une de ces séquences apparaît dans la réponse (la séquence n\'est pas affichée).',
  '',
  `Plage : 1 à ${STOP_MAX_COUNT} séquences, de ${STOP_MAX_LENGTH} caractères max, une par ligne`,
  `Défaut de ${props.engineName} : aucune (le template du modèle définit déjà ses balises de fin)`,
  props.modelStops.length ? `Ce modèle (${props.modelSource}) : ${props.modelStops.join(', ')}` : `Ce modèle : pas de séquence dans son ${props.modelSource}`,
  '',
  'Exemples : « ``` » pour s\'arrêter après un bloc de code, « 6. » pour couper une liste au 5e point.',
].join('\n'))
</script>
