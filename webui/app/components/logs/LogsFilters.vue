<template>
  <!-- Filtres des logs : catégorie (d'où vient la ligne), niveau (gravité), recherche texte. Les ensembles
       shownCategories / shownLevels appartiennent à LogsViewer, modifiés ici directement (Set réactifs) -->
  <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
    <div class="flex items-center gap-1.5">
      <span class="uppercase tracking-wide text-bc-text-secondary">Catégorie :</span>
      <button
        v-for="c in categories"
        :key="c.id"
        @click="toggle(shownCategories, c.id)"
        :title="c.hint"
        class="rounded-md border px-2 py-0.5 font-mono"
        :class="shownCategories.has(c.id) ? 'border-bc-orange text-bc-orange-light bg-bc-orange-tint' : 'border-bc-border text-bc-text-muted line-through'"
      >
        {{ c.label }} <span class="opacity-70">{{ counts.category[c.id] }}</span>
      </button>
    </div>

    <div class="flex items-center gap-1.5">
      <span class="uppercase tracking-wide text-bc-text-secondary">Niveau :</span>
      <button
        v-for="l in LEVELS"
        :key="l.id"
        @click="toggle(shownLevels, l.id)"
        class="rounded-md border px-2 py-0.5 font-mono"
        :class="shownLevels.has(l.id) ? l.activeClass : 'border-bc-border text-bc-text-muted line-through'"
      >
        {{ l.label }} <span class="opacity-70">{{ counts.level[l.id] }}</span>
      </button>
    </div>

    <input
      :value="query"
    @input="emit('update:query', $event.target.value)"
      type="search"
      :placeholder="kind === 'ollama' ? 'Rechercher (ex: error, qwen3, /api/chat)…' : 'Rechercher…'"
      title="Insensible à la casse — Échap pour effacer"
      @keydown.esc="emit('update:query', '')"
      class="w-64 px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange"
    />

    <span class="font-mono text-bc-text-secondary">
      {{ visibleCount }}<template v-if="isFiltered"> / {{ totalCount }}</template> ligne{{ visibleCount > 1 ? 's' : '' }}
    </span>
    <button v-if="isFiltered" @click="emit('reset')" class="text-bc-text-secondary hover:text-bc-text-primary underline">
      Réinitialiser
    </button>
  </div>
</template>

<script setup>
import { LEVELS } from '~/utils/logLines'

defineProps({
  kind: { type: String, required: true }, // format de la source (ollama, llamacpp, system…)
  categories: { type: Array, required: true },
  counts: { type: Object, required: true }, // { category: { id: n }, level: { id: n } } sur toutes les lignes reçues
  shownCategories: { type: Set, required: true },
  shownLevels: { type: Set, required: true },
  query: { type: String, default: '' },
  visibleCount: { type: Number, required: true },
  totalCount: { type: Number, required: true },
  isFiltered: { type: Boolean, default: false },
})
const emit = defineEmits(['update:query', 'reset'])

function toggle(set, id) {
  set.has(id) ? set.delete(id) : set.add(id)
}
</script>
