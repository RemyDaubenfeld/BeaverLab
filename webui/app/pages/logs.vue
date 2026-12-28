<template>
  <div class="flex max-h-full flex-col px-6 py-4">
    <!-- une source par onglet : Ollama, journal du système, chaque fournisseur ajouté qui a un conteneur -->
    <Tabs v-if="sources.length > 1" v-model="tab" :tabs="sources" label="Source des logs" id-prefix="logs" />
    <div :id="`logs-panel-${tab}`" role="tabpanel" :aria-labelledby="sources.length > 1 ? `logs-tab-${tab}` : undefined" class="flex min-h-0 flex-1 flex-col">
      <!-- un composant par source (:key) : changer d'onglet ferme l'ancien flux et repart de zéro -->
      <LogsViewer v-if="loaded" :key="currentSource.id" :source="currentSource" />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'

// sources disponibles (Ollama tant que la liste n'est pas lue) et onglet courant, gardé dans l'adresse (?tab=…)
const sources = ref([{ id: 'ollama', label: 'Ollama', kind: 'ollama' }])
const tab = useTabQuery(() => sources.value.map((s) => s.id))
const currentSource = computed(() => sources.value.find((s) => s.id === tab.value) ?? sources.value[0])

// liste lue avant la première connexion : avec ?tab=provider-…, on se connecte directement à la bonne source
const loaded = ref(false)
onMounted(async () => {
  try {
    sources.value = await $fetch('/api/log-sources')
  } catch {
    // liste illisible : Ollama seul
  }
  loaded.value = true
})
</script>
