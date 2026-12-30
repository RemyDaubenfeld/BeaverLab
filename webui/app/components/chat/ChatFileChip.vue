<template>
  <!-- Fichier joint au message en cours. PDF ou Word, avec un modèle qui lit les images : bouton pour joindre aussi ses
       pages, ou les images qu'il contient. Icône et croix hors du bloc qui passe à la ligne : elles restent sur la première -->
  <div class="flex max-w-full items-start gap-2 rounded-md border border-bc-border bg-bc-surface-alt px-2.5 py-0.5 text-xs/6 text-bc-text-primary">
    <DocumentTextIcon class="my-1 h-4 w-4 shrink-0 text-bc-text-muted" />
    <div class="flex min-w-0 grow flex-wrap items-center gap-x-2">
      <span class="min-w-0 truncate font-mono">{{ file.name }}</span>
      <span v-if="!file.text" :class="joined ? 'text-bc-text-secondary' : 'text-bc-warning'">sans texte</span>

      <template v-if="canSeeImages && (file.pdf || file.pictures)">
        <form v-if="choosing" class="flex min-w-0 flex-wrap items-center gap-x-1.5" @submit.prevent="addPages">
          <label class="flex items-center gap-1.5 text-bc-text-secondary">
            Pages
            <input
              ref="input"
              v-model="pages"
              type="text"
              :placeholder="`1-${file.pages}`"
              :aria-invalid="!!pagesError"
              @keydown.esc.stop="choosing = false"
              class="w-20 rounded-md border border-bc-border bg-bc-surface px-1.5 py-0.5 font-mono leading-4 text-bc-text-primary placeholder:text-bc-text-muted focus:border-bc-orange focus:outline-none"
            />
            sur {{ file.pages }}
          </label>
          <button type="submit" :disabled="busy || !!pagesError" class="rounded-md font-semibold text-bc-orange-light hover:underline disabled:cursor-not-allowed disabled:text-bc-text-muted disabled:no-underline cursor-pointer">Ajouter</button>
          <span v-if="pagesError" class="text-bc-warning">{{ pagesError }}</span>
        </form>
        <button
          v-else
          type="button"
          @click="start"
          :disabled="busy || room < 1"
          :title="room < 1 ? 'Nombre maximal d\'images atteint' : 'Pour que le modèle voie aussi les schémas et la mise en page'"
          class="shrink-0 rounded-md font-semibold text-bc-orange-light hover:underline disabled:cursor-not-allowed disabled:text-bc-text-muted disabled:no-underline cursor-pointer"
        >
          {{ file.pdf ? '+ pages en images' : `+ ses images (${Math.min(file.pictures.length, room)}${file.pictures.length > room ? ` sur ${file.pictures.length}` : ''})` }}
        </button>
      </template>
    </div>

    <button
      type="button"
      @click="emit('remove')"
      :disabled="busy"
      :aria-label="`Retirer ${file.name}`"
      title="Retirer le fichier"
      class="-mx-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-bc-text-secondary hover:text-bc-danger disabled:text-bc-text-muted disabled:cursor-not-allowed cursor-pointer"
    >
      <XMarkIcon class="h-3.5 w-3.5" />
    </button>
  </div>
</template>

<script setup>
import { ref, computed, nextTick } from 'vue'
import { DocumentTextIcon, XMarkIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  file: { type: Object, required: true }, // { name, text, pdf?, pages?, pictures? }
  canSeeImages: { type: Boolean, default: false },
  joined: { type: Boolean, default: false }, // au moins une de ses pages ou images est jointe
  room: { type: Number, required: true }, // images qu'on peut encore joindre au message
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['remove', 'add-images']) // add-images : (numéros de pages) pour un PDF, rien pour un Word

const firstPages = () => (Math.min(props.file.pages, props.room) > 1 ? `1-${Math.min(props.file.pages, props.room)}` : '1')
// un scan n'a rien d'autre à donner : le choix des pages est ouvert d'office
const choosing = ref(!!props.file.pdf && !props.file.text && props.room > 0)
const pages = ref(choosing.value ? firstPages() : '')
const input = ref(null)

const pagesError = computed(() => {
  const numbers = parsePages(pages.value, props.file.pages)
  if (!numbers) return `ex. 1-3 ou 2, 5 (de 1 à ${props.file.pages})`
  return numbers.length > props.room ? `${props.room} image${props.room > 1 ? 's' : ''} de plus au maximum` : ''
})

async function start() {
  if (!props.file.pdf) return emit('add-images')
  // une seule page : rien à choisir
  if (props.file.pages === 1) return emit('add-images', [1])
  pages.value = firstPages()
  choosing.value = true
  await nextTick()
  input.value?.select()
}
function addPages() {
  if (props.busy || pagesError.value) return
  choosing.value = false
  emit('add-images', parsePages(pages.value, props.file.pages))
}
</script>
