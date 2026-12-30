<template>
  <nav class="flex min-h-0 flex-col" aria-label="Conversations">
    <button
      type="button"
      @click="emit('new')"
      :disabled="disabled"
      class="mb-3 flex items-center justify-center gap-1.5 rounded-bc border-2 border-bc-border-strong bg-bc-orange px-3 py-1.5 text-sm font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
    >
      <PlusIcon class="h-4 w-4" />
      Nouvelle conversation
    </button>

    <div v-if="conversations.length" class="relative mb-2">
      <MagnifyingGlassIcon class="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-bc-text-muted" />
      <input
        v-model="query"
        type="search"
        placeholder="Rechercher…"
        aria-label="Rechercher dans les conversations"
        @keydown.esc="query = ''"
        class="w-full rounded-bc border border-bc-border bg-bc-surface-alt py-1.5 pl-8 pr-2 text-sm text-bc-text-primary placeholder:text-bc-text-muted focus:border-bc-orange focus:outline-none"
      />
    </div>
    <p v-if="results" role="status" class="mb-1 px-1 text-xs text-bc-text-secondary">{{ searchError || (shown.length ? `${shown.length} conversation${shown.length > 1 ? 's' : ''}` : 'Aucun résultat') }}</p>

    <p v-if="!conversations.length" class="px-1 text-xs text-bc-text-secondary">Aucune conversation enregistrée.</p>

    <ul class="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
      <li v-for="c in shown" :key="c.id">
        <div
          class="group flex items-center gap-1 rounded-bc border px-2 py-1.5"
          :class="c.id === currentId ? 'border-bc-orange bg-bc-orange-tint' : 'border-transparent hover:bg-bc-surface-alt'"
        >
          <ChatTitleInput
            v-if="editingId === c.id"
            :value="c.title"
            class="flex-1"
            @save="(title) => { editingId = null; emit('rename', c.id, title) }"
            @cancel="editingId = null"
          />
          <button
            v-else
            type="button"
            @click="emit('open', c.id, results?.get(c.id)?.message ?? null)"
            @dblclick="editingId = c.id"
            :disabled="disabled"
            class="min-w-0 flex-1 rounded-md text-left disabled:cursor-not-allowed cursor-pointer"
            :title="c.title"
          >
            <span class="block truncate text-sm" :class="c.id === currentId ? 'text-bc-text-primary' : 'text-bc-text-secondary'">{{ c.title }}</span>
            <span class="block truncate font-mono text-[10px] text-bc-text-secondary">{{ formatDate(c.updated_at) }} · {{ c.model ?? '—' }}<template v-if="c.provider && c.provider !== 'ollama'"> ({{ providerName(c.provider) }})</template></span>
            <span v-if="results?.get(c.id)?.match" class="mt-0.5 line-clamp-2 text-xs text-bc-text-secondary">…{{ results.get(c.id).before }}<mark class="bg-transparent font-semibold text-bc-orange-light">{{ results.get(c.id).match }}</mark>{{ results.get(c.id).after }}…</span>
          </button>
          <button
            v-if="editingId !== c.id"
            type="button"
            @click="editingId = c.id"
            title="Renommer la conversation"
            class="shrink-0 rounded-md p-1 text-bc-text-secondary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-bc-text-primary cursor-pointer"
          >
            <PencilSquareIcon class="h-3.5 w-3.5" />
          </button>
          <!-- suppression en deux temps, sans confirm() : 1er clic arme, 2e clic supprime -->
          <button
            type="button"
            @click="onDelete(c.id)"
            :disabled="disabled"
            :title="armedId === c.id ? 'Cliquer encore pour supprimer' : 'Supprimer la conversation'"
            class="shrink-0 rounded-md p-1 cursor-pointer disabled:cursor-not-allowed"
            :class="armedId === c.id ? 'bg-bc-danger text-bc-paper' : 'text-bc-danger/80 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-bc-danger'"
          >
            <TrashIcon class="h-3.5 w-3.5" />
          </button>
        </div>
      </li>
    </ul>
  </nav>
</template>

<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import { MagnifyingGlassIcon, PlusIcon, TrashIcon, PencilSquareIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  conversations: { type: Array, required: true },
  currentId: { type: String, default: null },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['new', 'open', 'delete', 'rename'])
const { providerName } = useChat()

// --- Recherche (titres, messages, fichiers joints), faite par le serveur dès 2 caractères
const query = ref('')
const results = ref(null) // Map id → résultat ; null : pas de recherche, toute la liste
const searchError = ref('')
const shown = computed(() => (results.value ? props.conversations.filter((c) => results.value.has(c.id)) : props.conversations))
let searchTimer = null
watch([query, () => props.conversations], () => {
  clearTimeout(searchTimer)
  const q = query.value.trim()
  if (q.length < 2) {
    results.value = null
    return
  }
  searchTimer = setTimeout(async () => {
    let found = []
    let error = ''
    try {
      found = await $fetch('/api/chat/search', { query: { q } })
    } catch {
      error = 'Recherche impossible'
    }
    if (query.value.trim() !== q) return // une autre recherche est partie entre-temps
    searchError.value = error
    results.value = new Map(found.map((r) => [r.id, r]))
  }, 200)
})
onUnmounted(() => clearTimeout(searchTimer))

const editingId = ref(null) // conversation en cours de renommage (crayon ou double-clic)

const armedId = ref(null)
let disarmTimer = null

function onDelete(id) {
  if (armedId.value === id) {
    armedId.value = null
    emit('delete', id)
    return
  }
  armedId.value = id
  clearTimeout(disarmTimer)
  disarmTimer = setTimeout(() => { armedId.value = null }, 3000)
}

function formatDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}
</script>
