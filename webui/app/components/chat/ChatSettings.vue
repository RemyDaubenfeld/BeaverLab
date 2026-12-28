<template>
  <!-- Réglages de la conversation ouverte. Les réglages sont modifiés directement dans la conversation (objet réactif
       de useChat.js) ; description et bornes de chaque réglage : shared/chatOptions.ts, partagé avec le serveur -->
  <aside class="flex flex-col gap-5 text-sm">
    <ChatModelPicker
      :conversation="conversation"
      :disabled="disabled"
      :groups="groups"
      :model-installed="modelInstalled"
      :global-id="globalId"
      :capabilities="capabilities"
    />

    <!-- Réflexion (modèles thinking uniquement) -->
    <div v-if="canThink">
      <label class="flex cursor-pointer select-none items-center justify-between gap-3">
        <span>
          <span class="font-display block text-xs font-semibold uppercase tracking-wide text-bc-text-secondary">Réflexion</span>
          <span class="text-xs text-bc-text-secondary">{{ conversation.think ? 'Le modèle réfléchit avant de répondre' : 'Réponse directe, sans réflexion' }}</span>
        </span>
        <input v-model="conversation.think" type="checkbox" :disabled="disabled" class="h-4 w-4 accent-bc-orange disabled:cursor-not-allowed" />
      </label>
    </div>

    <!-- Prompt système -->
    <div>
      <label for="chat-system" class="font-display mb-1.5 block text-xs font-semibold uppercase tracking-wide text-bc-text-secondary">Prompt système</label>
      <textarea
        id="chat-system"
        v-model="conversation.system"
        :disabled="disabled"
        rows="5"
        :placeholder="isOllama ? 'Vide : prompt système du modèle (modelfile)' : 'Vide : celui du template du modèle, s\'il en a un'"
        class="w-full resize-y rounded-bc border border-bc-border bg-bc-surface-alt px-2 py-1.5 text-xs text-bc-text-primary placeholder:text-bc-text-muted focus:border-bc-orange focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>

    <ChatSettingsSection title="Génération" :count="baseCount">
      <ChatNumberOption
        v-for="field in baseFields"
        :key="field.key"
        :field="field"
        :options="conversation.options"
        :disabled="disabled"
        :tooltip="tooltipFor(field)"
        :placeholder="placeholderFor(field)"
      />
      <p v-if="isOllama" class="text-xs leading-relaxed text-bc-text-secondary">
        Changer le contexte recharge le modèle. Pour un modèle à réflexion, la réflexion compte dans « Tokens max ».
      </p>
      <p v-else-if="engine === 'llamacpp'" class="text-xs leading-relaxed text-bc-text-secondary">
        Contexte : <span class="font-mono">{{ modelContext ? fmtNum(modelContext) : '?' }}</span> tokens, fixé par le preset
        (<span class="font-mono">ctx-size</span>, modifiable dans Paramétrage → {{ providerLabel }}). Pour un modèle à
        réflexion, la réflexion compte dans « Tokens max ».
      </p>
      <p v-else class="text-xs leading-relaxed text-bc-text-secondary">
        Contexte : <span class="font-mono">{{ modelContext ? fmtNum(modelContext) : '?' }}</span> tokens, fixé par
        {{ isCloud ? 'le service' : 'le serveur' }} {{ providerLabel }}{{ isCloud ? '' : ' au chargement du modèle' }}. Pour un modèle à réflexion, la réflexion compte dans « Tokens max ».
      </p>
    </ChatSettingsSection>

    <ChatSettingsSection title="Échantillonnage" :count="samplingCount">
      <ChatNumberOption
        v-for="field in samplingFields"
        :key="field.key"
        :field="field"
        :options="conversation.options"
        :disabled="disabled"
        :tooltip="tooltipFor(field)"
        :placeholder="placeholderFor(field)"
      />
      <ChatStopSequences
        :key="conversation.id"
        :options="conversation.options"
        :disabled="disabled"
        :model-stops="modelParams.stop ?? []"
        :engine-name="engineName"
        :model-source="modelSource"
      />
      <p class="text-xs leading-relaxed text-bc-text-secondary">
        Une seed fixe rend les réponses reproductibles : même modèle, mêmes réglages, même question → même réponse.
      </p>
    </ChatSettingsSection>

    <!-- Réponse : sortie structurée et maintien en mémoire (Ollama seulement : un preset reste chargé) -->
    <ChatSettingsSection title="Réponse" :show-count="false" :open="responseSet">
      <ChatFormatOption :key="conversation.id" v-model:error="schemaError" :options="conversation.options" :disabled="disabled" />
      <div v-if="isOllama">
        <label for="chat-keep-alive" class="mb-1 block w-fit cursor-help text-xs text-bc-text-secondary underline decoration-bc-text-muted decoration-dotted underline-offset-2" :title="KEEP_ALIVE_TOOLTIP">Garder chargé</label>
        <select
          id="chat-keep-alive"
          v-model="conversation.options.keep_alive"
          :disabled="disabled"
          class="w-full rounded-bc border border-bc-border bg-bc-surface-alt px-2 py-1 text-xs text-bc-text-primary focus:border-bc-orange focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option :value="null">Réglage du serveur (OLLAMA_KEEP_ALIVE)</option>
          <option value="5m">5 minutes</option>
          <option value="30m">30 minutes</option>
          <option value="1h">1 heure</option>
          <option value="-1">Toujours</option>
          <option value="0">Décharger après la réponse</option>
        </select>
      </div>
    </ChatSettingsSection>

    <p v-if="optionsError" class="text-xs text-bc-danger">{{ optionsError }}</p>
  </aside>
</template>

<script setup>
import { ref, computed } from 'vue'
import { BASE_FIELDS, SAMPLING_FIELDS, CLOUD_OPTION_KEYS, KEEP_ALIVE_TOOLTIP, chatOptionsError } from '#shared/chatOptions'

const props = defineProps({
  conversation: { type: Object, required: true },
  disabled: { type: Boolean, default: false },
  groups: { type: Array, default: () => [] }, // modèles par fournisseur [{ provider, provider_name, type, models, error? }] (useChatModel)
  current: { type: Object, default: null }, // modèle choisi, dans ces listes ({ name, capabilities, … })
  engine: { type: String, default: 'ollama' }, // moteur du fournisseur choisi : 'ollama', 'llamacpp' ou 'openai'
  modelInstalled: { type: Boolean, default: true },
  globalId: { type: String, default: 'ollama' }, // fournisseur global : seuls ses modèles sont proposés
  modelContext: { type: Number, default: null }, // contexte appliqué en « valeur du modèle » (modelfile ou preset)
  modelParameters: { type: Array, default: () => [] }, // paramètres du modelfile ou du preset ([{ key, value }])
})

const capabilities = computed(() => props.current?.capabilities ?? [])
const canThink = computed(() => capabilities.value.includes('thinking'))
const isOllama = computed(() => props.engine === 'ollama')
const providerLabel = computed(() => props.groups.find((g) => g.provider === props.conversation.provider)?.provider_name ?? props.conversation.provider)
// llama.cpp, compatible OpenAI : le contexte est celui du preset ou du serveur, pas un réglage de la conversation
const baseFields = computed(() => (isOllama.value ? BASE_FIELDS : BASE_FIELDS.filter((f) => f.key !== 'num_ctx')))
// service en ligne : seulement les réglages de l'API OpenAI standard (les autres ne lui sont pas envoyés)
const isCloud = computed(() => !!props.groups.find((g) => g.provider === props.conversation.provider)?.cloud)
const samplingFields = computed(() => (isCloud.value ? SAMPLING_FIELDS.filter((f) => CLOUD_OPTION_KEYS.includes(f.key)) : SAMPLING_FIELDS))

// --- « Valeur du modèle » : ce qui s'applique quand un réglage n'est pas fixé ---------------------
// le modelfile (Ollama), le preset (llama.cpp) ou les réglages du serveur (compatible OpenAI, lus dans /props),
// sinon le défaut du moteur — inconnu pour un serveur OpenAI quelconque
const fmtNum = (n) => n.toLocaleString('fr-FR')
const isOpenai = computed(() => props.engine === 'openai')
const engineName = computed(() => (isOllama.value ? 'Ollama' : isOpenai.value ? providerLabel.value : 'llama.cpp'))
const modelSource = computed(() => (isOllama.value ? 'modelfile' : isOpenai.value ? 'serveur' : 'preset'))
const engineDefault = (field) => (isOllama.value ? field.ollamaDefault : isOpenai.value ? 'inconnu' : field.llamacppDefault)

// paramètres du modèle choisi ; « stop » peut apparaître plusieurs fois
const modelParams = computed(() => {
  const out = {}
  for (const { key, value } of props.modelParameters ?? []) {
    if (key === 'stop') (out.stop ??= []).push(value)
    else out[key] = value
  }
  return out
})

function appliedValue(field) {
  if (field.key === 'num_ctx' && props.modelContext) return { value: fmtNum(props.modelContext), source: 'modèle' }
  if (modelParams.value[field.key] != null) return { value: modelParams.value[field.key], source: 'modèle' }
  return { value: engineDefault(field), source: 'moteur' }
}

function placeholderFor(field) {
  const { value, source } = appliedValue(field)
  if (source === 'modèle') return isOllama.value ? `valeur du modèle : ${value}` : `valeur du ${modelSource.value} : ${value}`
  return isOpenai.value ? 'défaut du serveur' : `défaut de ${engineName.value} : ${value}`
}

function tooltipFor(field) {
  const { value, source } = appliedValue(field)
  return [
    field.help,
    '',
    `Plage : ${fmtNum(field.min)} – ${fmtNum(field.max)}${field.integer ? ' (entier)' : ''}`,
    `Défaut de ${engineName.value} : ${engineDefault(field)}`,
    source === 'modèle' ? `Ce modèle (${modelSource.value}) : ${value}` : `Ce modèle : pas de valeur dans son ${modelSource.value}`,
    '',
    ...field.tips,
  ].join('\n')
}

// --- Sections : nombre de réglages fixés (une section qui en contient s'ouvre d'office) ---------
const options = computed(() => props.conversation.options)
const baseCount = computed(() => baseFields.value.filter((f) => options.value[f.key] !== null).length)
const samplingCount = computed(() =>
  samplingFields.value.filter((f) => options.value[f.key] !== null).length + (options.value.stop !== null ? 1 : 0))
const responseSet = computed(() => options.value.format !== null || options.value.keep_alive !== null)

// --- Erreur qui bloque l'envoi : schéma JSON en cours de saisie et invalide (pas encore dans les réglages), sinon
// la première règle enfreinte du catalogue partagé — même message que le refus du serveur
const schemaError = ref('')
const optionsError = computed(() => (schemaError.value ? `Schéma JSON : ${schemaError.value}.` : chatOptionsError(options.value)))

defineExpose({ optionsError, canThink })
</script>
