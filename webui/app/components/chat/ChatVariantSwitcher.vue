<template>
  <!-- ‹ 2/3 › : passe d'une variante d'un message à l'autre. Toujours visible : sinon, rien ne dit qu'il y en a d'autres -->
  <div class="flex items-center gap-0.5" role="group" aria-label="Variantes de ce message">
    <button
      v-for="side in sides"
      :key="side.name"
      type="button"
      :data-variant="side.name"
      :class="[side.name === 'next' ? 'order-3' : '', BUTTON]"
      :disabled="disabled || !side.target"
      :title="side.label"
      :aria-label="side.label"
      @click="emit('select', side.target.id, side.name)"
    >
      <component :is="side.icon" class="h-3.5 w-3.5" />
    </button>
    <span class="order-2 min-w-[2rem] text-center font-mono text-[11px] text-bc-text-secondary">{{ index + 1 }}/{{ variants.length }}</span>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/vue/24/outline'

const props = defineProps({
  variants: { type: Array, required: true }, // de la plus ancienne à la plus récente
  currentId: { type: String, required: true },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['select']) // (id de la variante, bouton utilisé)

const BUTTON = 'flex h-6 w-6 items-center justify-center rounded-md text-bc-orange-light hover:bg-bc-surface-alt cursor-pointer disabled:cursor-not-allowed disabled:bg-transparent disabled:text-bc-text-muted'

const index = computed(() => props.variants.findIndex((v) => v.id === props.currentId))
const sides = computed(() => [
  { name: 'prev', label: 'Variante précédente', icon: ChevronLeftIcon, target: props.variants[index.value - 1] },
  { name: 'next', label: 'Variante suivante', icon: ChevronRightIcon, target: props.variants[index.value + 1] },
])
</script>
