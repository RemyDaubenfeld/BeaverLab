<template>
  <!-- Onglet Benchmark : juge et réglages de génération par défaut d'un run.
       novalidate : la validation native des champs numériques n'accepte que min + n × step (avec min=512 et
       step=1024, 8192 était refusé) ; c'est le serveur qui valide (PUT /api/settings), avec un message clair -->
  <form class="space-y-5" novalidate @submit.prevent="save('benchmark')">
    <!-- Juge par défaut -->
    <div>
      <label for="set-judge" class="block text-sm text-bc-text-secondary mb-1">Juge par défaut du benchmark</label>
      <select
        id="set-judge"
        v-model="form.default_judge"
        class="w-80 max-w-full px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-sm text-bc-text-primary focus:outline-none focus:border-bc-orange"
      >
        <option value="">Par défaut ({{ defaults.default_judge ?? 'lib/config.py' }})</option>
        <optgroup v-for="g in judgeGroups ?? []" :key="g.provider_name" :label="g.provider_name">
          <option v-for="name in g.models" :key="name" :value="name">{{ name }}</option>
        </optgroup>
      </select>
      <p class="mt-1 text-xs text-bc-text-secondary">
        Présélectionné au lancement d'un benchmark. Il note les réponses d'un modèle une fois ses tests finis, avec la carte
        graphique pour lui seul : un gros modèle convient, et ne ralentit pas les mesures.
      </p>
    </div>

    <!-- Réglages de génération par défaut du benchmark -->
    <div>
      <label class="flex items-center gap-1.5 text-sm text-bc-text-secondary cursor-pointer select-none mb-1">
        <input v-model="customOptions" type="checkbox" class="accent-bc-orange" />
        Réglages de génération par défaut du benchmark personnalisés
      </label>
      <p v-if="!customOptions" class="text-xs text-bc-text-secondary">
        Valeurs de lib/config.py : <span class="font-mono">{{ formatRunOptions(defaults.benchmark_options) }}</span>.
      </p>
      <div v-else class="flex flex-wrap items-end gap-x-8 gap-y-3 mt-2">
        <div>
          <label class="block text-xs text-bc-text-secondary mb-1" for="set-temperature">Température</label>
          <div class="flex items-center gap-2">
            <input id="set-temperature" v-model.number="form.benchmark_options.temperature" type="number" min="0" max="2" step="0.1"
              :disabled="modelValue.temperature"
              class="w-20 px-2 py-1 text-sm rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-bc-text-primary disabled:opacity-40" />
            <label class="flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
              <input v-model="modelValue.temperature" type="checkbox" class="accent-bc-orange" /> valeur du modèle
            </label>
          </div>
        </div>
        <div>
          <label class="block text-xs text-bc-text-secondary mb-1" for="set-num-ctx">Contexte (num_ctx)</label>
          <div class="flex items-center gap-2">
            <input id="set-num-ctx" v-model.number="form.benchmark_options.num_ctx" type="number" min="1024" max="262144" step="1024"
              :disabled="modelValue.num_ctx"
              class="w-24 px-2 py-1 text-sm rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-bc-text-primary disabled:opacity-40" />
            <label class="flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
              <input v-model="modelValue.num_ctx" type="checkbox" class="accent-bc-orange" /> valeur du modèle
            </label>
          </div>
        </div>
        <div>
          <label class="block text-xs text-bc-text-secondary mb-1" for="set-num-predict">Tokens max par réponse</label>
          <input id="set-num-predict" v-model.number="form.benchmark_options.num_predict" type="number" min="128" max="32768" step="128"
            class="w-24 px-2 py-1 text-sm rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-bc-text-primary" />
        </div>
        <div>
          <label class="block text-xs text-bc-text-secondary mb-1" for="set-seed"
            title="Graine du tirage aléatoire : à seed et réglages égaux, un modèle redonne la même réponse, donc deux runs sont comparables">Seed</label>
          <div class="flex items-center gap-2">
            <input id="set-seed" v-model.number="form.benchmark_options.seed" type="number" min="0" max="2147483647" step="1"
              :disabled="modelValue.seed"
              class="w-24 px-2 py-1 text-sm rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-bc-text-primary disabled:opacity-40" />
            <label class="flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
              <input v-model="modelValue.seed" type="checkbox" class="accent-bc-orange" /> aléatoire
            </label>
          </div>
        </div>
      </div>
      <p v-if="customOptions" class="mt-1 text-xs text-bc-text-secondary">
        Préremplissent la section « Réglages de génération » du benchmark. Astuce : 4096 tokens max évite de couper les modèles à raisonnement pendant leur réflexion.
      </p>
    </div>

    <SettingsSaveButton tab="benchmark" />
  </form>
</template>

<script setup>
const { form, defaults, customOptions, modelValue, save } = useSettingsForm()
const { judgeGroups, loadJudges } = useJudges()
onMounted(loadJudges)
const { formatRunOptions } = useBenchmarkFormat()
</script>
