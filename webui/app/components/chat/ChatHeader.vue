<template>
  <!-- En-tête de la conversation : titre (clic = renommer), bouton du modèle qui ouvre/ferme les réglages -->
  <header class="flex items-center gap-3 border-b border-bc-border px-4 py-2.5">
    <ChatTitleInput
      v-if="editingTitle"
      :value="conversation.title"
      class="font-display flex-1 font-semibold"
      @save="(title) => { editingTitle = false; renameConversation(conversation.id, title) }"
      @cancel="editingTitle = false"
    />
    <h1 v-else class="min-w-0 flex-1">
      <button
        type="button"
        @click="editingTitle = true"
        title="Renommer la conversation"
        class="group flex max-w-full items-center gap-1.5 rounded-md text-left cursor-pointer"
      >
        <span class="font-display truncate text-sm font-semibold text-bc-text-primary">{{ conversation.title }}</span>
        <PencilSquareIcon class="h-3.5 w-3.5 shrink-0 text-bc-text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    </h1>
    <details v-if="thread.length" ref="exportMenu" class="relative" @keydown.esc="closeExport(true)" @focusout="(e) => { if (!exportMenu.contains(e.relatedTarget)) closeExport() }">
      <summary title="Exporter la conversation" aria-label="Exporter la conversation" class="flex cursor-pointer list-none items-center rounded-md px-2 py-1 text-bc-text-secondary hover:bg-bc-surface-alt hover:text-bc-text-primary">
        <ArrowDownTrayIcon class="h-4 w-4" />
      </summary>
      <div class="absolute right-0 top-full z-20 mt-1 w-64 rounded-bc border-2 border-bc-border-strong bg-bc-surface p-1 shadow-bc-hard">
        <button v-for="format in EXPORTS" :key="format.id" type="button" @click="exportAs(format.id)" class="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left hover:bg-bc-surface-alt">
          <span class="block text-sm text-bc-text-primary">{{ format.label }}</span>
          <span class="block text-xs text-bc-text-secondary">{{ format.hint }}</span>
        </button>
      </div>
    </details>
    <button
      type="button"
      @click="emit('update:showSettings', !showSettings)"
      :aria-pressed="showSettings"
      title="Modèle, réflexion, prompt système, réglages"
      class="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs cursor-pointer"
      :class="showSettings ? 'bg-bc-surface-alt text-bc-text-primary' : 'text-bc-text-secondary hover:text-bc-text-primary hover:bg-bc-surface-alt'"
    >
      <AdjustmentsHorizontalIcon class="h-4 w-4" />
      <span class="font-mono">{{ conversation.model ?? 'aucun modèle' }}</span>
      <span
        v-if="conversation.provider !== 'ollama'"
        class="rounded-md border border-bc-border bg-bc-surface-alt px-1.5 py-0.5 font-mono text-[10px] text-bc-text-secondary"
      >{{ providerName(conversation.provider) }}</span>
    </button>
  </header>
</template>

<script setup>
import { ref, watch } from 'vue'
import { AdjustmentsHorizontalIcon, ArrowDownTrayIcon, PencilSquareIcon } from '@heroicons/vue/24/outline'

defineProps({
  showSettings: { type: Boolean, default: true }, // panneau des réglages ouvert (v-model:show-settings)
})
const emit = defineEmits(['update:showSettings'])

const { conversation, thread, renameConversation, providerName } = useChat()

// --- Export
const EXPORTS = [
  { id: 'md', label: 'Markdown', hint: 'Le fil affiché, à lire ou partager' },
  { id: 'json', label: 'JSON', hint: 'Tout : variantes, réflexions, réglages' },
]
const exportMenu = ref(null)
function closeExport(focus = false) {
  if (!exportMenu.value) return
  exportMenu.value.open = false
  if (focus) exportMenu.value.querySelector('summary').focus()
}
function exportAs(format) {
  const c = conversation.value
  if (format === 'md') downloadText(exportName(c.title, 'md'), conversationToMarkdown(c, thread.value), 'text/markdown')
  else downloadText(exportName(c.title, 'json'), `${JSON.stringify(c, null, 2)}\n`, 'application/json')
  closeExport(true)
}

const editingTitle = ref(false)
// autre conversation ouverte : renommage en cours abandonné
watch(() => conversation.value?.id, () => { editingTitle.value = false })
</script>
