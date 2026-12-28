<template>
  <!-- Section repliable du panneau des réglages du chat. Dépliée d'office quand elle contient un réglage actif
       (sinon on ne verrait pas qu'il s'applique), avec leur nombre dans le titre -->
  <details class="group" :open="count > 0 || open">
    <summary class="font-display flex cursor-pointer select-none items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-bc-text-secondary">
      <ChevronRightIcon class="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
      {{ title }}
      <span v-if="showCount && count" class="font-mono font-normal normal-case text-bc-orange-light">({{ count }} fixé{{ count > 1 ? 's' : '' }})</span>
    </summary>
    <div class="mt-2.5 space-y-2.5">
      <slot />
    </div>
  </details>
</template>

<script setup>
import { ChevronRightIcon } from '@heroicons/vue/24/outline'

defineProps({
  title: { type: String, required: true },
  count: { type: Number, default: 0 }, // réglages fixés (pas « valeur du modèle »)
  showCount: { type: Boolean, default: true }, // afficher « (n fixés) » dans le titre
  open: { type: Boolean, default: false }, // dépliée même sans réglage fixé
})
</script>
