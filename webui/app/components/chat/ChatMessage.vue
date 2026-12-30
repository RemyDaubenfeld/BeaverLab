<template>
  <!-- Message de l'utilisateur : texte brut, aligné à droite ; « modifier » ouvre un champ à la place de la bulle -->
  <div v-if="message.role === 'user'" class="group flex flex-col items-end gap-1">
    <ChatMessageEditor
      v-if="editing"
      :content="message.content"
      :locked="locked"
      :send-error="sendError"
      @cancel="closeEditor"
      @submit="(text) => emit('edit', text)"
    />
    <div v-else class="max-w-[80%] whitespace-pre-wrap break-words rounded-bc border-2 border-bc-border-strong bg-bc-orange-tint px-3.5 py-2.5 text-sm text-bc-text-primary shadow-bc-hard-sm">
      <div v-if="message.images?.length" class="flex flex-wrap gap-2" :class="message.content ? 'mb-2' : ''">
        <a v-for="(image, i) in message.images" :key="image.id" :href="imageUrl(image)" target="_blank" rel="noopener" :title="image.label ? `${image.label} (ouvrir)` : 'Ouvrir l\'image'" class="block rounded-bc">
          <img :src="imageUrl(image)" :width="image.width" :height="image.height" :alt="image.label ?? `Image ${i + 1} jointe au message`" class="h-auto max-h-60 w-auto max-w-full rounded-bc border border-bc-border" />
        </a>
      </div>
      <div v-if="message.files?.length" class="space-y-1.5 whitespace-normal" :class="message.content ? 'mb-2' : ''">
        <details v-for="(file, i) in message.files" :key="i" class="group/file rounded-md border border-bc-border bg-bc-surface text-xs">
          <summary class="flex cursor-pointer select-none items-center gap-1.5 rounded-md px-2.5 py-1.5">
            <DocumentTextIcon class="h-4 w-4 shrink-0 text-bc-text-muted" />
            <span class="min-w-0 truncate font-mono">{{ file.name }}</span>
            <span class="shrink-0 text-bc-text-secondary">{{ lineCount(file.text) }}</span>
            <ChevronDownIcon class="h-3.5 w-3.5 shrink-0 text-bc-text-muted transition-transform group-open/file:rotate-180" />
          </summary>
          <pre class="max-h-72 overflow-auto border-t border-bc-border px-2.5 py-2 font-mono text-[11px] leading-relaxed text-bc-text-secondary">{{ file.text }}</pre>
        </details>
      </div>{{ message.content }}
    </div>
    <div v-if="!editing" class="flex min-h-6 items-center gap-x-3 font-mono text-[11px] text-bc-text-secondary">
      <button
        v-if="!locked"
        ref="editButton"
        type="button"
        @click="editing = true"
        class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center gap-1 rounded-md hover:text-bc-text-primary cursor-pointer transition-opacity"
        title="Modifier ce message et relancer (l'original et sa suite sont gardés)"
      >
        <PencilSquareIcon class="w-3.5 h-3.5" />
        modifier
      </button>
      <ChatVariantSwitcher
        v-if="variants.length > 1"
        align-end
        :variants="variants"
        :current-id="message.id"
        :disabled="locked"
        @select="(id, side) => emit('select-variant', id, side)"
        @delete="emit('delete-variant')"
      />
    </div>
  </div>

  <!-- Réponse du modèle : réflexion repliable, Markdown, stats -->
  <div v-else class="group">
    <!-- l'autre moteur a été vidé de la carte graphique pour faire de la place (voir chatProviders.service.ts) -->
    <p v-for="notice in message.notices ?? []" :key="notice" class="mb-1.5 flex items-center gap-1.5 text-xs text-bc-text-secondary">
      <ArrowsRightLeftIcon class="h-3.5 w-3.5 shrink-0 text-bc-text-muted" />
      {{ notice }}
    </p>
    <div v-if="message.thinking" class="mb-2">
      <button
        type="button"
        @click="showThinking = !showThinking"
        class="flex items-center gap-1.5 rounded-md text-xs text-bc-text-secondary hover:text-bc-text-primary cursor-pointer"
        :aria-expanded="showThinking"
      >
        <LightBulbIcon class="w-4 h-4" :class="thinkingLive ? 'text-bc-warning animate-pulse' : ''" />
        <span>{{ thinkingLive ? 'Réflexion en cours…' : 'Réflexion' }}</span>
        <span class="font-mono">({{ thinkingWords }} mots)</span>
        <ChevronDownIcon class="w-3.5 h-3.5 transition-transform" :class="showThinking ? 'rotate-180' : ''" />
      </button>
      <div
        v-if="showThinking"
        class="mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-bc-border pl-3 text-xs leading-relaxed text-bc-text-secondary"
      >{{ message.thinking }}</div>
    </div>

    <div
      v-if="message.content"
      class="bc-markdown text-sm text-bc-text-secondary"
      @click="onMarkdownClick"
      v-html="html"
    />
    <p v-else-if="live && !message.thinking" class="flex items-center gap-2 text-sm text-bc-text-secondary">
      <span class="inline-block h-2 w-2 animate-pulse rounded-full bg-bc-orange" />
      {{ waitingLabel }}
    </p>

    <p v-if="message.error" class="mt-2 rounded-bc border border-bc-danger-dark bg-bc-danger-tint px-3 py-2 text-sm text-bc-danger">
      {{ message.error }}
    </p>
    <p v-if="cutWarning" class="mt-2 rounded-bc border border-bc-warning-dark bg-bc-warning-tint px-3 py-1.5 text-xs text-bc-warning">
      {{ cutWarning }}
    </p>

    <p v-if="identicalTo" class="mt-2 text-xs text-bc-text-secondary">{{ identicalTo }}</p>

    <div v-if="!live" class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-bc-text-secondary">
      <span v-for="part in statParts" :key="part.label" :title="part.title">{{ part.label }}</span>
      <span v-if="message.settings" :title="describeReplySettings(message.settings)" class="cursor-help underline decoration-bc-text-muted decoration-dotted underline-offset-2">réglages</span>
      <ChatVariantSwitcher
        v-if="variants.length > 1"
        :variants="variants"
        :current-id="message.id"
        :disabled="locked"
        @select="(id, side) => emit('select-variant', id, side)"
        @delete="emit('delete-variant')"
      />
      <button
        v-if="!locked"
        type="button"
        @click="emit('regenerate')"
        :disabled="!!sendError"
        class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center gap-1 rounded-md hover:text-bc-text-primary cursor-pointer transition-opacity disabled:cursor-not-allowed disabled:text-bc-text-muted"
        :title="sendError || 'Demander une autre réponse avec le modèle et les réglages actuels (celle-ci est gardée)'"
      >
        <ArrowPathIcon class="w-3.5 h-3.5" />
        régénérer
      </button>
      <button
        v-if="message.content"
        type="button"
        @click="copy(message.content, 'message')"
        class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center gap-1 rounded-md hover:text-bc-text-primary cursor-pointer transition-opacity"
        title="Copier la réponse (Markdown)"
      >
        <ClipboardDocumentIcon class="w-3.5 h-3.5" />
        {{ copied === 'message' ? 'copié' : 'copier' }}
      </button>
      <button
        v-if="message.content && !locked"
        type="button"
        @click="emit('to-test')"
        class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center gap-1 rounded-md hover:text-bc-text-primary cursor-pointer transition-opacity"
        title="Créer un test du benchmark à partir de cette question (par exemple si la réponse est ratée)"
      >
        <BeakerIcon class="w-3.5 h-3.5" />
        en faire un test
      </button>
      <button
        v-if="hasRaw"
        type="button"
        @click="emit('raw')"
        class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center gap-1 rounded-md hover:text-bc-text-primary cursor-pointer transition-opacity"
        title="Voir la requête envoyée à Ollama et sa réponse brute"
      >
        <CodeBracketIcon class="w-3.5 h-3.5" />
        requête brute
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { BeakerIcon, LightBulbIcon, ChevronDownIcon, ClipboardDocumentIcon, CodeBracketIcon, DocumentTextIcon, PencilSquareIcon, ArrowPathIcon, ArrowsRightLeftIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  message: { type: Object, required: true },
  live: { type: Boolean, default: false }, // réponse en cours de génération
  variants: { type: Array, default: () => [] }, // messages de même parent, celui-ci compris
  locked: { type: Boolean, default: false }, // une réponse est en cours : ni régénérer, ni changer de variante
  sendError: { type: String, default: '' }, // pourquoi « régénérer » et « modifier » sont bloqués
  hasRaw: { type: Boolean, default: false }, // requête brute disponible (réponses générées dans cette session)
})
const emit = defineEmits(['raw', 'to-test', 'regenerate', 'edit', 'select-variant', 'delete-variant']) // edit : (nouveau texte)

const { imageUrl } = useChat()
function lineCount(text) {
  const n = text.replace(/\n$/, '').split('\n').length
  return `${n} ligne${n > 1 ? 's' : ''}`
}

// --- Modification d'un message envoyé : le focus revient sur « modifier » après une annulation
const editing = ref(false)
const editButton = ref(null)
async function closeEditor() {
  editing.value = false
  await nextTick()
  editButton.value?.focus()
}

const html = computed(() => renderMarkdown(props.message.content))

// --- Réflexion : dépliée tant que le modèle réfléchit sans avoir commencé sa réponse, repliée ensuite
// (une fois, automatiquement ; l'utilisateur peut ensuite la rouvrir)
const thinkingLive = computed(() => props.live && !props.message.content)
const showThinking = ref(thinkingLive.value)
watch(thinkingLive, (now, before) => {
  if (before && !now) showThinking.value = false
  if (now) showThinking.value = true
})
const thinkingWords = computed(() => (props.message.thinking ?? '').split(/\s+/).filter(Boolean).length)

const waitingLabel = computed(() => 'En attente du modèle… (le premier message peut prendre du temps : chargement en mémoire)')

// --- Stats sous la réponse
const fmtSec = (s) => (s == null ? null : s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`)

const statParts = computed(() => {
  const s = props.message.stats
  const parts = []
  if (props.message.model) {
    const via = props.message.provider_name ? ` (${props.message.provider_name})` : ''
    parts.push({ label: `${props.message.model}${via}`, title: via ? `Modèle qui a produit cette réponse, dans ${props.message.provider_name}` : 'Modèle qui a produit cette réponse, dans Ollama' })
  }
  if (!s) return parts
  if (s.tokens != null) parts.push({ label: `${s.tokens} tokens`, title: 'Tokens générés (réflexion comprise)' })
  if (s.tokens_per_sec != null) parts.push({ label: `${s.tokens_per_sec} tok/s`, title: 'Vitesse de génération (hors lecture du prompt)' })
  if (s.ttft_sec != null) {
    const load = s.load_sec >= 0.5 ? ` dont chargement ${fmtSec(s.load_sec)}` : ''
    parts.push({ label: `TTFT ${fmtSec(s.ttft_sec)}${load}`, title: 'Temps avant le premier token, mesuré par le navigateur. Le chargement du modèle en mémoire est compté dedans quand il a eu lieu.' })
  }
  if (s.prompt_tokens != null) parts.push({ label: `contexte ${s.prompt_tokens} tok`, title: 'Tokens du prompt envoyé (prompt système + historique + message)' })
  if (s.total_sec != null) parts.push({ label: fmtSec(s.total_sec), title: s.continued ? 'Durée de la dernière suite' : 'Durée totale' })
  if (s.continued) parts.push({ label: `continuée ×${s.continued}`, title: 'Réponse prolongée avec « Continuer » : les stats sont celles de la dernière suite' })
  return parts
})

const cutWarning = computed(() => {
  const reason = props.message.stats?.done_reason
  if (reason === 'stopped') return 'Génération arrêtée.'
  if (reason === 'length') {
    return props.message.content
      ? 'Réponse coupée : limite « Tokens max » ou contexte plein.'
      : 'Aucune réponse : la limite « Tokens max » (ou le contexte) a été atteinte pendant la réflexion. Monte « Tokens max » ou coupe la réflexion, puis régénère.'
  }
  return ''
})

// Même texte qu'une variante plus ancienne : dit pourquoi, pour que ça ne passe pas pour un bug
const identicalTo = computed(() => {
  const { message, variants, live } = props
  if (live || !message.content || message.error) return ''
  const n = variants.findIndex((v) => v.content === message.content)
  if (n === -1 || variants[n].id === message.id) return ''
  const { seed, temperature } = message.settings?.options ?? {}
  const why = seed != null ? ' : la seed est fixe, change-la pour obtenir un autre texte'
    : temperature === 0 ? ' : à température 0, le modèle choisit toujours le même texte' : ''
  return `Identique à la variante ${n + 1}${why}.`
})

// --- Copier (réponse entière, ou un bloc de code via son bouton « Copier »)
const copied = ref(null)
async function copy(text, key) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = key
    setTimeout(() => { if (copied.value === key) copied.value = null }, 1500)
  } catch {
    // presse-papiers refusé (contexte non sécurisé) : rien à faire de plus
  }
}

// boutons « Copier » des blocs de code, générés dans le HTML Markdown (voir utils/markdown.js)
function onMarkdownClick(event) {
  const button = event.target.closest('[data-copy-code]')
  if (!button) return
  const code = button.closest('pre')?.querySelector('code')?.textContent ?? ''
  navigator.clipboard.writeText(code).then(() => {
    button.textContent = 'Copié'
    setTimeout(() => { button.textContent = 'Copier' }, 1500)
  }).catch(() => {})
}
</script>
