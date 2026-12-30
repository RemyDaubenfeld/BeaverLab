<template>
  <!-- Saisie : erreur éventuelle, jauge de contexte, message, et les boutons Continuer / Régénérer / Arrêter / Envoyer.
       Entrée envoie, Maj + Entrée passe à la ligne -->
  <div class="border-t px-4 py-3" :class="dragging ? 'border-bc-orange bg-bc-orange-tint' : 'border-bc-border'" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">
    <p v-if="errorMessage" class="mx-auto mb-2 max-w-3xl text-sm text-bc-danger">{{ errorMessage }}</p>
    <ChatContextGauge class="mx-auto mb-2 max-w-3xl" :messages="thread" :system="conversation.system" :draft="draft" :draft-images="images" :draft-files="files" :num-ctx="numCtx" />
    <!-- images jointes au message en cours -->
    <ul v-if="images.length" class="mx-auto mb-2 flex max-w-3xl flex-wrap gap-2" aria-label="Images jointes">
      <li v-for="(image, i) in images" :key="image.key" class="relative">
        <img :src="image.url" :alt="image.name" :title="`${image.name} — ${image.width} × ${image.height}`" class="h-16 w-16 rounded-bc border-2 border-bc-border-strong object-cover" />
        <button
          type="button"
          @click="images.splice(i, 1)"
          :disabled="sending"
          :aria-label="`Retirer ${image.name}`"
          title="Retirer l'image"
          class="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-bc-border-strong bg-bc-surface text-bc-text-secondary hover:text-bc-danger disabled:text-bc-text-muted disabled:cursor-not-allowed cursor-pointer"
        >
          <XMarkIcon class="h-3.5 w-3.5" />
        </button>
      </li>
    </ul>
    <!-- fichiers texte joints au message en cours -->
    <ul v-if="files.length" class="mx-auto mb-2 flex max-w-3xl flex-wrap gap-2" aria-label="Fichiers joints">
      <li v-for="(file, i) in files" :key="file.key" class="flex max-w-full items-center gap-1.5 rounded-md border border-bc-border bg-bc-surface-alt px-2.5 py-1.5 text-xs text-bc-text-primary">
        <DocumentTextIcon class="h-4 w-4 shrink-0 text-bc-text-muted" />
        <span class="min-w-0 truncate font-mono">{{ file.name }}</span>
        <button
          type="button"
          @click="files.splice(i, 1)"
          :disabled="sending"
          :aria-label="`Retirer ${file.name}`"
          title="Retirer le fichier"
          class="shrink-0 rounded-md text-bc-text-secondary hover:text-bc-danger disabled:text-bc-text-muted disabled:cursor-not-allowed cursor-pointer"
        >
          <XMarkIcon class="h-3.5 w-3.5" />
        </button>
      </li>
    </ul>
    <p v-if="imageProblem" role="alert" class="mx-auto mb-2 max-w-3xl text-sm text-bc-warning">{{ imageProblem }}</p>
    <div class="mx-auto flex max-w-3xl items-end gap-2">
      <input ref="picker" type="file" multiple class="hidden" @change="onPick" />
      <button
        type="button"
        @click="picker.click()"
        :disabled="!conversation.model || sending"
        :title="canSeeImages ? 'Joindre des fichiers texte ou des images (ou les coller, ou les glisser ici)' : `Joindre des fichiers texte (ou les glisser ici). ${noVision}`"
        aria-label="Joindre des fichiers"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-orange-light shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        <PaperClipIcon class="h-4 w-4" />
      </button>
      <textarea
        ref="input"
        v-model="draft"
        rows="1"
        :placeholder="conversation.model ? `Message à ${conversation.model}…` : 'Choisis d\'abord un modèle (bouton en haut à droite)'"
        :disabled="!conversation.model"
        @keydown.enter.exact.prevent="submit"
        @input="autoGrow"
        @paste="onPaste"
        class="max-h-48 min-h-[2.5rem] flex-1 resize-none rounded-bc border-2 border-bc-border-strong bg-bc-surface-alt px-3 py-2 text-sm text-bc-text-primary placeholder:text-bc-text-muted focus:border-bc-orange focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      />
      <button
        v-if="canContinue"
        type="button"
        @click="continueReply({ think: thinkParam })"
        :disabled="!!settingsError"
        title="Prolonger la dernière réponse là où elle s'est arrêtée"
        class="flex h-10 shrink-0 items-center gap-1.5 rounded-bc border-2 border-bc-border-strong bg-bc-surface px-3 text-sm font-semibold text-bc-orange-light shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        <ForwardIcon class="h-4 w-4" />
        Continuer
      </button>
      <button
        v-if="canRegenerate"
        type="button"
        @click="regenerate({ think: thinkParam })"
        :disabled="!!settingsError"
        title="Régénérer la dernière réponse avec le modèle et les réglages actuels (l'ancienne est gardée)"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-orange-light shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        <ArrowPathIcon class="h-4 w-4" />
      </button>
      <button
        v-if="streaming"
        type="button"
        @click="stop"
        class="h-10 shrink-0 rounded-bc border-2 border-bc-border-strong bg-bc-danger px-4 text-sm font-semibold text-bc-paper shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer"
      >
        Arrêter
      </button>
      <button
        v-else
        type="button"
        @click="submit"
        :disabled="!canSend"
        :title="settingsError || ''"
        class="h-10 shrink-0 rounded-bc border-2 border-bc-border-strong bg-bc-orange px-4 text-sm font-semibold text-bc-ink shadow-bc-hard-sm transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:border-bc-border disabled:bg-bc-surface-alt disabled:text-bc-text-muted disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
      >
        Envoyer
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, nextTick, watch } from 'vue'
import { ArrowPathIcon, DocumentTextIcon, ForwardIcon, PaperClipIcon, XMarkIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  thinkParam: { type: Boolean, default: null }, // réflexion : true/false pour un modèle qui sait réfléchir, null sinon
  settingsError: { type: String, default: '' }, // réglage invalide dans le panneau : envoi bloqué
  numCtx: { type: Number, default: null }, // contexte effectif, pour la jauge
})

const { conversation, thread, streaming, errorMessage, canRegenerate, canContinue, canSeeImages, providerName, uploadImages, send, regenerate, continueReply, stop } = useChat()

const draft = ref('')
const input = ref(null)
const sending = ref(false) // images en cours d'enregistrement, juste avant l'envoi
const canSend = computed(() => !!conversation.value?.model && (!!draft.value.trim() || images.value.length > 0 || files.value.length > 0)
  && !(images.value.length && !canSeeImages.value) && !props.settingsError && !streaming.value && !sending.value)

// --- Images et fichiers texte joints : choisis, collés ou glissés
const files = ref([]) // { key, name, text }
const images = ref([]) // { key, data, url, width, height, name }
const picker = ref(null)
const dragging = ref(false)
const imageError = ref('')
let nextKey = 0
const noVision = computed(() => {
  const { model, provider } = conversation.value ?? {}
  if (!model) return 'Choisis d\'abord un modèle'
  return provider === 'ollama' ? `${model} ne lit pas les images`
    : `${model} ne lit pas les images. Pour llama.cpp, elles s'activent par preset dans Paramétrage → ${providerName(provider)}`
})
const imageProblem = computed(() => imageError.value || (images.value.length && !canSeeImages.value ? `${noVision.value}. Retire les images ou change de modèle.` : ''))

// un SVG est du texte : aucun modèle ne le lit comme image
const isImage = (file) => file.type.startsWith('image/') && file.type !== 'image/svg+xml'

async function addFiles(chosen) {
  const problems = []
  for (const file of chosen) {
    try {
      if (isImage(file)) {
        if (!canSeeImages.value) throw new Error(noVision.value)
        if (images.value.length >= MAX_CHAT_IMAGES) throw new Error(`${MAX_CHAT_IMAGES} images au plus par message`)
        images.value.push({ key: nextKey++, ...await prepareImage(file) })
      } else {
        if (files.value.length >= MAX_CHAT_FILES) throw new Error(`${MAX_CHAT_FILES} fichiers au plus par message`)
        files.value.push({ key: nextKey++, ...await readTextFile(file) })
      }
    } catch (e) {
      problems.push(e.message)
    }
  }
  imageError.value = [...new Set(problems)].join('. ')
}
function onPick(event) {
  addFiles([...event.target.files])
  event.target.value = '' // rechoisir le même fichier doit marcher
}
function onPaste(event) {
  const pasted = [...event.clipboardData.files]
  // un tableur ou un traitement de texte colle aussi une image de la sélection : le texte passe avant
  if (!pasted.length || event.clipboardData.types.includes('text/plain')) return
  event.preventDefault()
  addFiles(pasted)
}
function onDrop(event) {
  dragging.value = false
  const dropped = [...event.dataTransfer.files]
  if (dropped.length) addFiles(dropped)
}
watch(canSeeImages, () => { imageError.value = '' })

async function submit() {
  if (!canSend.value) return
  const text = draft.value
  let saved = []
  if (images.value.length) {
    imageError.value = ''
    sending.value = true
    try {
      saved = await uploadImages(images.value)
    } catch (e) {
      imageError.value = e.data?.statusMessage ?? 'Image non enregistrée : le message n\'est pas parti.'
      return
    } finally {
      sending.value = false
    }
    images.value = []
  }
  const attached = files.value.map(({ name, text }) => ({ name, text }))
  files.value = []
  imageError.value = ''
  draft.value = ''
  await nextTick()
  autoGrow()
  await send(text, { think: props.thinkParam, images: saved, files: attached })
  input.value?.focus()
}

// le champ grandit avec le texte (jusqu'à max-h-48)
function autoGrow() {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}
</script>
