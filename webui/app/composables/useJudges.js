import { ref, computed } from 'vue'

// Modèles utilisables comme juge du benchmark (Ollama et presets llama.cpp) : [{ provider_name, models: [nom] }].
// null = pas encore lus. Partagé par l'onglet Tests, le Comparatif, les Runs et Paramétrage.
const judgeGroups = ref(null)

async function loadJudges() {
  try {
    judgeGroups.value = await $fetch('/api/benchmark/judges')
  } catch {
    // liste inconnue : on ne dit pas « introuvable », le script vérifiera
  }
}

const judgeNames = computed(() => new Set((judgeGroups.value ?? []).flatMap((g) => g.models)))
/** false seulement si la liste est lue et que le juge n'y est pas. */
const judgeAvailable = (name) => !judgeGroups.value || judgeNames.value.has(name)

export function useJudges() {
  return { judgeGroups, loadJudges, judgeAvailable }
}

/** Juge par défaut (Paramétrage → Benchmark, sinon lib/config.py), null s'il n'est pas disponible. */
export function useDefaultJudge() {
  const name = ref(null)
  const judge = computed(() => (name.value && judgeAvailable(name.value) ? name.value : null))
  async function loadDefaultJudge() {
    loadJudges()
    const { settings, defaults } = await $fetch('/api/settings').catch(() => ({}))
    name.value = settings?.default_judge ?? defaults?.default_judge ?? null
  }
  return { judge, loadDefaultJudge }
}
