<template>
  <!-- Bouton « Enregistrer » des onglets de réglages (Général, Benchmark) : bouton submit du formulaire de l'onglet,
       avec le résultat du dernier enregistrement de CET onglet -->
  <div class="flex items-center gap-3">
    <button
      type="submit"
      :disabled="saving"
      class="px-4 py-1.5 text-sm rounded-bc font-display font-semibold border-2 border-bc-border-strong bg-bc-orange text-bc-ink shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-orange-dark active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50"
    >
      {{ saving ? 'Enregistrement…' : 'Enregistrer' }}
    </button>
    <span v-if="saveStatus?.tab === tab" class="text-xs" :class="saveStatus.error ? 'text-bc-danger' : 'text-bc-green'">{{ saveStatus.message }}</span>
  </div>
</template>

<script setup>
defineProps({
  tab: { type: String, required: true }, // onglet du formulaire : 'general' ou 'benchmark'
})
const { saving, saveStatus } = useSettingsForm()
</script>
