<template>
  <!-- ‹ 2/3 › : passe d'une variante d'un message à l'autre. Toujours visible : sinon, rien ne dit qu'il y en a d'autres.
       « supprimer » au survol, en deux clics (comme une conversation) -->
  <div class="flex items-center gap-0.5" role="group" aria-label="Variantes de ce message">
    <template v-for="part in parts" :key="part">
      <span v-if="part === 'count'" class="min-w-[2rem] text-center font-mono text-[11px] text-bc-text-secondary">{{ index + 1 }}/{{ variants.length }}</span>
      <button
        v-else-if="part !== 'delete'"
        type="button"
        :data-variant="part"
        :class="BUTTON"
        :disabled="disabled || !sides[part].target"
        :title="sides[part].label"
        :aria-label="sides[part].label"
        @click="emit('select', sides[part].target.id, part)"
      >
        <component :is="sides[part].icon" class="h-3.5 w-3.5" />
      </button>
      <button
        v-else-if="!disabled"
        type="button"
        @click="onDelete"
        @blur="armed = false"
        @keydown.esc="armed = false"
        title="Supprimer cette variante et tout ce qui la suit"
        class="flex items-center gap-1 rounded-md px-1 py-0.5 cursor-pointer transition-opacity"
        :class="[alignEnd ? 'mr-1' : 'ml-1', armed ? 'bg-bc-danger text-bc-paper' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-bc-danger']"
      >
        <TrashIcon class="h-3.5 w-3.5" />
        {{ armed ? confirmLabel : 'supprimer' }}
      </button>
    </template>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { ChevronLeftIcon, ChevronRightIcon, TrashIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  variants: { type: Array, required: true }, // de la plus ancienne à la plus récente
  currentId: { type: String, required: true },
  alignEnd: { type: Boolean, default: false }, // aligné à droite : « supprimer » avant les flèches, qui restent au bord
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['select', 'delete']) // select : (id de la variante, bouton utilisé)

const { followersCount } = useChat()

const BUTTON = 'flex h-6 w-6 items-center justify-center rounded-md text-bc-orange-light hover:bg-bc-surface-alt cursor-pointer disabled:cursor-not-allowed disabled:bg-transparent disabled:text-bc-text-muted'

// --- Suppression : le 1er clic arme et annonce ce qui partira avec la variante, le 2e supprime
const armed = ref(false)
const confirmLabel = computed(() => {
  const n = followersCount(props.currentId)
  return n ? `confirmer (et ${n} message${n > 1 ? 's' : ''} après)` : 'confirmer'
})
function onDelete() {
  if (armed.value) emit('delete')
  armed.value = !armed.value
}

const index = computed(() => props.variants.findIndex((v) => v.id === props.currentId))
const sides = computed(() => ({
  prev: { label: 'Variante précédente', icon: ChevronLeftIcon, target: props.variants[index.value - 1] },
  next: { label: 'Variante suivante', icon: ChevronRightIcon, target: props.variants[index.value + 1] },
}))
// Ordre dans la page = ordre à l'écran (pas de classes order-*) : Tab suit ce qu'on voit
const parts = computed(() => (props.alignEnd ? ['delete', 'prev', 'count', 'next'] : ['prev', 'count', 'next', 'delete']))
</script>
