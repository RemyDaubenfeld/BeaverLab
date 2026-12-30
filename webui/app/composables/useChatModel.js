import { ref, computed, watch, onMounted } from 'vue'

// Modèle de la conversation ouverte (page WebUI) : liste proposée, choix automatique, fiche du modèle.
// À appeler une fois, dans le setup de la page (lit les réglages et les presets à son ouverture).
//
// Seuls les modèles du FOURNISSEUR GLOBAL sont proposés (Paramétrage → Général) : Ollama, ou les presets d'un
// fournisseur ajouté. Une ancienne conversation d'un autre fournisseur garde le sien (avec un avertissement).
export function useChatModel() {
  const { conversation, providerGroups, loadProviderModels, canSeeImages } = useChat()
  const { modelName, modelList } = useModels()

  // réglages lus dans Paramétrage : modèle par défaut du fournisseur global, et ce fournisseur ; undefined = pas encore lus
  const defaults = ref(undefined)
  const providersLoaded = ref(false)

  onMounted(async () => {
    loadProviderModels().finally(() => { providersLoaded.value = true })
    try {
      const { settings } = await $fetch('/api/settings')
      const global = settings.global_provider ?? 'ollama'
      // modèle par défaut : celui enregistré pour le fournisseur global (un par fournisseur)
      defaults.value = { model: settings.default_chat_models?.[global] ?? null, global }
    } catch {
      defaults.value = { model: null, global: 'ollama' }
    }
  })

  // Modèles capables de converser (pas l'embedding seul) du fournisseur global. Presets d'un fournisseur ajouté :
  // `name` = nom du preset, capacités reprises du modèle d'Ollama au même fichier, contexte et réglages du preset.
  // `type` : moteur, pour les valeurs par défaut des réglages. Gardé sous forme de groupes (un seul) : ChatSettings
  // sait en afficher plusieurs.
  const globalId = computed(() => defaults.value?.global ?? 'ollama')
  const chatGroups = computed(() => {
    if (globalId.value === 'ollama') {
      return [{
        provider: 'ollama', provider_name: 'Ollama', type: 'ollama',
        models: (modelList.value ?? []).filter((m) => m.capabilities?.includes('completion'))
          .map((m) => ({ name: m.name, capabilities: m.capabilities ?? [] })),
      }]
    }
    return providerGroups.value.filter((g) => g.provider === globalId.value).map((g) => ({
      ...g,
      models: g.models.filter((m) => m.capabilities.includes('completion')).map((m) => ({ ...m, name: m.preset })),
    }))
  })
  const findModel = (provider, name) =>
    chatGroups.value.find((g) => g.provider === provider)?.models.find((m) => m.name === name) ?? null
  const currentModel = computed(() => findModel(conversation.value?.provider ?? 'ollama', conversation.value?.model))
  const isOllama = computed(() => (conversation.value?.provider ?? 'ollama') === 'ollama')
  // moteur du fournisseur de la conversation (même s'il n'est plus le global : une ancienne conversation garde le sien)
  const engine = computed(() => (isOllama.value ? 'ollama'
    : providerGroups.value.find((g) => g.provider === conversation.value?.provider)?.type ?? 'llamacpp'))
  // avertissement « plus installé » seulement une fois la liste du fournisseur lue
  const modelInstalled = computed(() =>
    !defaults.value || (isOllama.value ? !modelList.value : !providersLoaded.value) || !!currentModel.value)

  // Choix automatique, parmi les modèles du fournisseur global : quand la conversation n'a pas encore de modèle, ou
  // quand elle est encore vide et que son modèle est chez un autre fournisseur (global changé depuis : « Nouvelle
  // conversation » reprend le modèle de la précédente). Une conversation commencée garde son modèle.
  // Ordre : modèle par défaut de ce fournisseur (Paramétrage) ; sinon, dans Ollama, le modèle chargé en mémoire
  // (réponse immédiate) ; sinon le premier. On attend les réglages et les listes pour ne pas choisir trop tôt.
  watch([modelList, conversation, defaults, providersLoaded, () => conversation.value?.messages.length], () => {
    const c = conversation.value
    const d = defaults.value
    if (!c || !modelList.value || !d || !providersLoaded.value) return
    const group = chatGroups.value[0]
    if (!group?.models.length) return
    if (c.model && (c.messages.length || c.provider === group.provider)) return
    c.provider = group.provider
    c.model = (d.model && findModel(group.provider, d.model)?.name)
      || (group.provider === 'ollama' && group.models.find((m) => m.name === modelName.value)?.name)
      || group.models[0].name
  }, { immediate: true })

  const canThink = computed(() => !!currentModel.value?.capabilities?.includes('thinking'))
  // true/false pour un modèle à réflexion ; null sinon (paramètre non envoyé : Ollama refuse `think` pour un modèle qui n'a pas la capacité)
  const thinkParam = computed(() => (canThink.value ? conversation.value.think : null))

  // Images : capacité lue chez le fournisseur de la conversation, même s'il n'est plus le global (currentModel est alors null)
  watch(() => {
    const { model, provider } = conversation.value ?? {}
    const found = isOllama.value ? modelList.value?.find((m) => m.name === model)
      : providerGroups.value.find((g) => g.provider === provider)?.models.find((m) => m.preset === model)
    return !!found?.capabilities?.includes('vision')
  }, (sees) => { canSeeImages.value = sees }, { immediate: true })

  // Fiche du modèle choisi : contexte appliqué en « valeur du modèle » (jauge de contexte), réglages du modelfile
  // et template (requête brute). Ollama : /api/model/show, rechargée à chaque changement de modèle. Preset d'un
  // fournisseur ajouté : son contexte (ctx-size) et ses réglages, déjà dans la liste ; pas de template (llama-server
  // applique celui du fichier GGUF, Ollama le sien : ils ne se comparent pas).
  const ollamaInfo = ref(null)
  watch(() => [conversation.value?.model, conversation.value?.provider], async ([name, provider]) => {
    ollamaInfo.value = null
    if (!name || (provider ?? 'ollama') !== 'ollama') return
    try {
      const info = await $fetch('/api/model/show', { query: { name } })
      if (conversation.value?.model === name) ollamaInfo.value = info // le modèle a pu changer entre-temps
    } catch {
      // modèle supprimé ou Ollama injoignable : pas de jauge, le chat reste utilisable
    }
  }, { immediate: true })
  const modelInfo = computed(() => {
    if (isOllama.value) return ollamaInfo.value
    const m = currentModel.value
    return m ? { context: { configured: m.context }, parameters: m.parameters ?? [], template: null } : null
  })
  // llama.cpp : le contexte est celui du preset, num_ctx de la conversation n'est pas envoyé
  const effectiveContext = computed(() =>
    (isOllama.value ? conversation.value?.options.num_ctx : null) ?? modelInfo.value?.context?.configured ?? null)

  return { globalId, chatGroups, currentModel, engine, modelInstalled, thinkParam, modelInfo, effectiveContext }
}
