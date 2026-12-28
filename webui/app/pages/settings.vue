<template>
  <div class="px-6 py-4 max-w-5xl">
    <Tabs v-model="tab" :tabs="tabs" label="Paramétrage" id-prefix="settings" />

    <!-- un composant par onglet (components/settings/). Général et Benchmark : réglages de la WebUI
         (webui/.data/settings.json), un formulaire par onglet qui n'enregistre que ses propres champs
         (état partagé : useSettingsForm.js) -->
    <div :id="`settings-panel-${tab}`" role="tabpanel" :aria-labelledby="`settings-tab-${tab}`">
      <p v-if="(tab === 'general' || tab === 'benchmark') && !form" class="text-sm text-bc-text-secondary">Chargement des réglages…</p>
      <SettingsGeneralTab v-else-if="tab === 'general'" />
      <SettingsBenchmarkTab v-else-if="tab === 'benchmark'" />
      <SettingsOllamaTab v-else-if="tab === 'ollama'" />
      <!-- fournisseur ajouté : llama.cpp (presets modifiables) ou compatible OpenAI (lecture seule) ; :key = type
           compris, pour remonter l'onglet quand on change le type d'un fournisseur -->
      <SettingsOpenaiProviderTab v-else-if="providerTab?.type === 'openai'" :key="`${providerTab.id}-openai`" :provider="providerTab" />
      <SettingsProviderTab v-else-if="providerTab" :key="providerTab.id" :provider="providerTab" />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted } from 'vue'

const { form, saved, loadSettings, isDirty } = useSettingsForm()
onMounted(loadSettings)

// onglets : les deux de réglages (avec un point quand ils ont des modifications non enregistrées), Ollama, puis un
// par fournisseur ENREGISTRÉ (configuration de son serveur, presets)
const savedProviders = computed(() => saved.value?.providers ?? [])
const tabs = computed(() => [
  { id: 'general', label: 'Général', dot: isDirty('general') },
  { id: 'benchmark', label: 'Benchmark', dot: isDirty('benchmark') },
  { id: 'ollama', label: 'Ollama' },
  ...savedProviders.value.map((p) => ({ id: `provider-${p.id}`, label: p.name })),
])
const tab = useTabQuery(() => tabs.value.map((t) => t.id))
const providerTab = computed(() => savedProviders.value.find((p) => tab.value === `provider-${p.id}`) ?? null)
</script>
