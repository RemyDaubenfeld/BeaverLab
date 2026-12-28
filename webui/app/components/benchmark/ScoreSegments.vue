<template>
  <!-- Note sur 5 en 5 segments, au demi-segment près : se lit d'un coup d'œil, même dans une liste de cartes.
       La couleur (qualité de la note) vient du parent — scoreBarBg() du comparatif — pour rester la même que
       partout ailleurs ; ce composant ne fait que la géométrie. -->
  <span
    role="img"
    :aria-label="label"
    :title="label"
    class="inline-flex shrink-0 items-center"
    :class="size === 'sm' ? 'gap-0.5' : 'gap-1'"
  >
    <span
      v-for="(fill, i) in fills"
      :key="i"
      class="relative overflow-hidden rounded-[3px] border border-bc-border bg-bc-surface-alt"
      :class="size === 'sm' ? 'h-2 w-2.5' : 'h-2.5 w-4'"
    >
      <span v-if="fill" class="absolute inset-y-0 left-0" :class="color" :style="{ width: fill * 100 + '%' }" />
    </span>
  </span>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  score: { type: Number, required: true },
  // classe de fond des segments pleins (bg-bc-…), choisie par le parent selon la note
  color: { type: String, required: true },
  size: { type: String, default: 'md' }, // 'md' | 'sm'
})

// arrondi au demi : 3,7 → 3,5 (trois segments pleins, un à moitié), comme on lirait une note en étoiles
const fills = computed(() => {
  const rounded = Math.round(Math.min(5, Math.max(0, props.score)) * 2) / 2
  return [0, 1, 2, 3, 4].map((i) => Math.min(1, Math.max(0, rounded - i)))
})

// virgule décimale : c'est le libellé lu à voix haute / en infobulle, pas un chiffre technique
const label = computed(() => `${props.score.toFixed(1).replace('.', ',')} / 5`)
</script>
