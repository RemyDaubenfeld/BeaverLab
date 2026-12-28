<template>
  <!-- Choix du modèle de la conversation (modèles du fournisseur global), avertissements et capacités du modèle -->
  <div>
    <label for="chat-model" class="font-display mb-1.5 block text-xs font-semibold uppercase tracking-wide text-bc-text-secondary">Modèle</label>
    <!-- valeur « fournisseur|modèle » : un même nom peut exister chez deux fournisseurs -->
    <select
      id="chat-model"
      v-model="selected"
      :disabled="disabled"
      class="w-full rounded-bc border border-bc-border bg-bc-surface-alt px-2 py-1.5 font-mono text-xs text-bc-text-primary focus:border-bc-orange focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      <option :value="null" disabled>Choisir un modèle…</option>
      <option v-if="conversation.model && !modelInstalled" :value="selected" disabled>{{ conversation.model }} (absent)</option>
      <template v-if="visibleGroups.length > 1">
        <optgroup v-for="g in visibleGroups" :key="g.provider" :label="g.provider_name">
          <option v-for="m in g.models" :key="m.name" :value="`${g.provider}|${m.name}`" :title="m.ollama_model ? `Même fichier que ${m.ollama_model} dans Ollama` : undefined">{{ m.name }}</option>
        </optgroup>
      </template>
      <template v-else>
        <option v-for="m in visibleGroups[0]?.models ?? []" :key="m.name" :value="`${visibleGroups[0].provider}|${m.name}`">{{ m.name }}</option>
      </template>
    </select>
    <p v-if="conversation.model && !modelInstalled" class="mt-1 text-xs text-bc-warning">
      {{ notListedReason }} : choisis-en un autre pour continuer.
    </p>
    <p v-for="g in groups.filter((x) => x.error)" :key="g.provider" class="mt-1 text-xs text-bc-warning">
      {{ g.error }} : ses modèles ne sont pas proposés.
    </p>
    <div v-if="capabilities.length" class="mt-1.5 flex flex-wrap gap-1">
      <span
        v-for="cap in capabilities"
        :key="cap"
        class="rounded-md border border-bc-border bg-bc-surface-alt px-1.5 py-0.5 font-mono text-[10px] text-bc-text-secondary"
      >{{ cap }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'

// `conversation` : modifiée directement (provider + model), comme le reste du panneau
const props = defineProps({
  conversation: { type: Object, required: true },
  disabled: { type: Boolean, default: false },
  groups: { type: Array, default: () => [] }, // modèles par fournisseur [{ provider, provider_name, type, models, error? }] (useChatModel)
  modelInstalled: { type: Boolean, default: true }, // le modèle de la conversation est dans la liste
  globalId: { type: String, default: 'ollama' }, // fournisseur global : seuls ses modèles sont proposés
  capabilities: { type: Array, default: () => [] }, // capacités du modèle choisi
})

const { providerName } = useChat()

// groupes affichés : Ollama toujours, les autres s'ils ont des modèles
const visibleGroups = computed(() => props.groups.filter((g) => g.provider === 'ollama' || g.models.length))
const selected = computed({
  get: () => (props.conversation.model ? `${props.conversation.provider ?? 'ollama'}|${props.conversation.model}` : null),
  set: (value) => {
    const i = value.indexOf('|')
    props.conversation.provider = value.slice(0, i)
    props.conversation.model = value.slice(i + 1)
  },
})

// modèle de la conversation absent de la liste : autre fournisseur que le global, ou modèle disparu
const notListedReason = computed(() => {
  const p = props.conversation.provider ?? 'ollama'
  if (p !== props.globalId) {
    return `Ce modèle est dans ${providerName(p)}, qui n'est pas le fournisseur global (Paramétrage → Général)`
  }
  return p === 'ollama' ? 'Ce modèle n\'est plus installé' : 'Ce preset n\'existe plus'
})
</script>
