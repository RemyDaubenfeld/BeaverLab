<template>
  <div class="flex h-full gap-5 px-6 pb-6">
    <!-- Conversations enregistrées -->
    <ChatConversationList
      class="hidden w-60 shrink-0 lg:flex"
      :conversations="conversations"
      :current-id="conversation?.id ?? null"
      :disabled="streaming"
      @new="newConversation()"
      @open="(id, message) => openConversation(id, message)"
      @delete="deleteConversation"
      @rename="renameConversation"
    />

    <!-- Conversation ouverte : en-tête, fil des messages, saisie (components/chat/ ; état dans useChat.js) -->
    <section v-if="conversation" class="flex min-w-0 flex-1 flex-col rounded-bc border-2 border-bc-border-strong bg-bc-surface shadow-bc-hard">
      <ChatHeader v-model:show-settings="showSettings" />
      <ChatThread :think-param="thinkParam" :settings-error="settingsError" @raw="(message) => { rawMessage = message }" @to-test="(message) => { testDraft = replyToTest(thread, message) }" />
      <ChatComposer :think-param="thinkParam" :settings-error="settingsError" :num-ctx="effectiveContext" />
    </section>

    <!-- Réglages de la conversation -->
    <ChatSettings
      v-if="conversation && showSettings"
      ref="settings"
      class="w-72 shrink-0 overflow-y-auto rounded-bc border-2 border-bc-border-strong bg-bc-surface p-4 shadow-bc-hard"
      :conversation="conversation"
      :disabled="streaming"
      :groups="chatGroups"
      :current="currentModel"
      :engine="engine"
      :model-installed="modelInstalled"
      :global-id="globalId"
      :model-context="modelInfo?.context?.configured ?? null"
      :model-parameters="modelInfo?.parameters ?? []"
    />

    <ChatRawModal
      v-if="rawMessage && rawExchange(rawMessage)"
      :exchange="rawExchange(rawMessage)"
      :template="rawMessage.provider ? null : modelInfo?.template ?? null"
      @close="rawMessage = null"
    />

    <!-- « en faire un test » : formulaire du benchmark, rempli depuis une réponse -->
    <TestsManagerModal v-if="testDraft" :draft="testDraft" @close="testDraft = null" />
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'

const {
  conversations, conversation, thread, streaming, rawExchange,
  newConversation, loadConversations, openConversation, deleteConversation, renameConversation,
} = useChat()
// modèle de la conversation : liste du fournisseur global, choix automatique, fiche (contexte, réglages, réflexion)
const { globalId, chatGroups, currentModel, engine, modelInstalled, thinkParam, modelInfo, effectiveContext } = useChatModel()

const showSettings = ref(true)
const settings = ref(null)
const rawMessage = ref(null) // réponse dont la requête brute est affichée
const testDraft = ref(null) // test préparé depuis une réponse (utils/replyToTest.js)
// réglage invalide dans le panneau (bornes, schéma JSON) : bloque l'envoi
const settingsError = computed(() => settings.value?.optionsError ?? '')

onMounted(() => {
  loadConversations()
  if (!conversation.value) newConversation()
})
</script>
