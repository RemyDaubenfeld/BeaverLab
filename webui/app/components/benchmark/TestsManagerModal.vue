<template>
  <Modal size="xl" @close="emit('close')">
    <template #header>{{ view === 'list' ? 'Gérer les tests' : editingId ? 'Modifier le test' : draft ? 'Nouveau test depuis le chat' : 'Nouveau test' }}</template>

    <!-- ───────────────────────── Liste ───────────────────────── -->
    <div v-if="view === 'list'">
      <div class="flex items-center justify-between mb-3">
        <p class="text-xs text-bc-text-secondary">{{ totalTestCount }} tests, {{ groupedCategories.length }} groupes</p>
        <button
          @click="startCreate"
          class="px-3 py-1.5 text-sm rounded-bc border-2 border-bc-border-strong shadow-bc-hard-sm bg-bc-orange text-bc-ink cursor-pointer transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
        >
          + Nouveau test
        </button>
      </div>

      <p v-if="loading" class="text-sm text-bc-text-secondary">Chargement…</p>
      <p v-else-if="loadError" class="text-sm text-bc-danger">{{ loadError }}</p>

      <div v-else class="max-h-[65vh] overflow-y-auto space-y-4 pr-1">
        <div v-for="group in groupedCategories" :key="group.id">
          <h3 class="font-display text-xs font-medium uppercase tracking-wide text-bc-text-secondary mb-1.5">{{ group.label }}</h3>
          <div class="space-y-2">
            <div v-for="category in group.categories" :key="category.id" class="rounded-bc border border-bc-border bg-bc-surface-alt">
              <div class="px-3 py-1.5 text-xs font-medium text-bc-text-secondary border-b border-bc-border">
                {{ categoryLabels[category.id] ?? category.id }}
                <span class="text-bc-text-secondary">({{ category.tests.length }})</span>
              </div>
              <details v-for="test in category.tests" :key="test.id" class="group border-t border-bc-border first:border-t-0">
                <summary class="flex items-center justify-between gap-2 px-3 py-2 text-sm cursor-pointer select-none">
                  <span class="flex items-center gap-2 min-w-0" :title="test.id">
                    <component :is="categoryIcons[category.id] ?? defaultCategoryIcon" class="w-4 h-4 text-bc-text-muted shrink-0" />
                    <span class="text-bc-text-primary truncate">{{ test.label }}</span>
                    <ChevronDownIcon class="w-4 h-4 text-bc-text-muted shrink-0 transition-transform group-open:rotate-180" />
                  </span>
                  <span class="flex items-center gap-2 shrink-0">
                    <button @click.stop.prevent="startEdit(category.id, test)" class="text-xs text-bc-text-secondary hover:text-bc-text-primary cursor-pointer">
                      Modifier
                    </button>
                    <button @click.stop.prevent="remove(test.id)" :disabled="deletingId === test.id" class="text-xs text-bc-danger/80 hover:text-bc-danger disabled:opacity-40 cursor-pointer">
                      {{ deletingId === test.id ? '…' : 'Supprimer' }}
                    </button>
                  </span>
                </summary>
                <div class="px-3 pb-3 text-xs text-bc-text-secondary space-y-1.5">
                  <p><span class="text-bc-text-secondary">Prompt :</span> <span class="whitespace-pre-wrap">{{ test.prompt }}</span></p>
                  <p v-if="test.checks?.rules?.length"><span class="text-bc-text-secondary">Mots-clés :</span> {{ test.checks.rules.join(', ') }}</p>
                  <p v-if="test.checks?.judge_criteria"><span class="text-bc-text-secondary">Critères juge :</span> {{ test.checks.judge_criteria }}</p>
                  <p v-if="test.expected_tool"><span class="text-bc-text-secondary">Outil attendu :</span> {{ test.expected_tool }}</p>
                  <p v-if="test.expected_answer"><span class="text-bc-text-secondary">Réponse attendue :</span> {{ test.expected_answer }}</p>
                  <p v-if="test.images?.length"><span class="text-bc-text-secondary">Images :</span> {{ test.images.join(', ') }}</p>
                  <p v-if="test.passages?.length"><span class="text-bc-text-secondary">Extraits ({{ test.passages.length }}) :</span> <span class="whitespace-pre-wrap">{{ test.passages.join('\n---\n') }}</span></p>
                  <p v-if="test.checks?.forbidden?.length"><span class="text-bc-text-secondary">Interdits :</span> {{ test.checks.forbidden.join(', ') }}</p>
                  <p v-if="test.expected_json || test.expected_patterns || test.code_tests"><span class="text-bc-text-secondary">Vérification exacte, sans juge :</span> <span class="whitespace-pre-wrap break-all font-mono">{{ checksText(test, EXACT_CHECK_KEYS) }}</span></p>
                  <p v-if="test.rules_only"><span class="text-bc-text-secondary">Notation :</span> mots-clés seuls, sans juge</p>
                  <p v-if="test.expect_refusal"><span class="text-bc-text-secondary">Réponse attendue :</span> refus (information absente des extraits)</p>
                </div>
              </details>
            </div>
          </div>
        </div>
      </div>

      <p v-if="deleteError" class="mt-3 text-sm text-bc-danger">{{ deleteError }}</p>
    </div>

    <!-- ───────────────────────── Créé depuis le chat ───────────────────────── -->
    <div v-else-if="view === 'created'" class="text-sm text-bc-text-secondary">
      <p role="status">Test <code class="font-mono text-bc-text-primary">{{ form.id }}</code> ajouté à la banque. Il se lance depuis la page Benchmark, onglet Tests.</p>
      <div class="mt-4 flex justify-end gap-2">
        <button type="button" @click="emit('close')" class="px-3 py-1.5 text-sm rounded-bc border-2 border-bc-border-strong shadow-bc-hard-sm bg-bc-surface text-bc-text-primary hover:bg-bc-surface-alt cursor-pointer transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none">Rester dans le chat</button>
        <NuxtLink to="/benchmark" class="px-3 py-1.5 text-sm rounded-bc border-2 border-bc-border-strong shadow-bc-hard-sm bg-bc-orange text-bc-ink cursor-pointer transition-transform duration-75 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none">Ouvrir le Benchmark</NuxtLink>
      </div>
    </div>

    <!-- ───────────────────────── Formulaire ───────────────────────── -->
    <div v-else>
      <template v-if="draft">
        <p v-for="warning in draft.warnings" :key="warning" class="mb-2 rounded-bc border border-bc-warning-dark bg-bc-warning-tint px-3 py-1.5 text-xs text-bc-warning">{{ warning }}</p>
        <details class="group mb-3 rounded-bc border border-bc-border bg-bc-surface-alt text-xs text-bc-text-secondary">
          <summary class="flex cursor-pointer select-none items-center gap-2 px-3 py-2">
            <span class="min-w-0 break-words">Réponse obtenue dans le chat<template v-if="draft.model"> (<span class="font-mono text-bc-text-primary">{{ draft.model }}</span>)</template>, pour écrire les critères</span>
            <ChevronDownIcon class="h-4 w-4 shrink-0 text-bc-text-muted transition-transform group-open:rotate-180" />
          </summary>
          <div class="max-h-60 overflow-y-auto whitespace-pre-wrap break-words px-3 pb-3">{{ draft.reply }}</div>
        </details>
      </template>
      <button v-else @click="view = 'list'" class="text-xs text-bc-text-secondary hover:text-bc-text-primary mb-3 cursor-pointer">← Retour à la liste</button>

      <div class="grid grid-cols-2 gap-3 mb-3">
        <label class="text-xs text-bc-text-secondary">
          Catégorie (groupe de capacité)
          <select v-model="form.group" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary">
            <option v-for="id in capabilityOrder" :key="id" :value="id">{{ capabilityGroupLabels[id] }}</option>
          </select>
        </label>
        <label class="text-xs text-bc-text-secondary">
          Sous-catégorie
          <select v-model="form.category" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary">
            <option v-for="id in categoriesForGroup" :key="id" :value="id">{{ categoryLabels[id] ?? id }}</option>
          </select>
        </label>
      </div>

      <label class="block text-xs text-bc-text-secondary mb-3">
        Identifiant (unique, sans espace)
        <input v-model="form.id" type="text" placeholder="ex: code_sort_list" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary font-mono" />
      </label>

      <label class="block text-xs text-bc-text-secondary mb-3">
        Libellé
        <input v-model="form.label" type="text" placeholder="ex: Tri d'une liste" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary" />
      </label>

      <label class="block text-xs text-bc-text-secondary mb-3">
        Prompt
        <textarea v-model="form.prompt" rows="5" placeholder="Instruction envoyée au modèle testé…" class="mt-1 w-full px-3 py-2 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted resize-y"></textarea>
      </label>

      <label class="block text-xs text-bc-text-secondary mb-3">
        Mots-clés attendus (séparés par des virgules, scoring par règles)
        <input v-model="form.rules" type="text" placeholder="def, return, ->" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary" />
      </label>

      <label class="block text-xs text-bc-text-secondary mb-3">
        Critères d'évaluation pour le juge LLM
        <textarea v-model="form.judgeCriteria" rows="3" placeholder="Sur quoi le juge doit-il évaluer la réponse ?" class="mt-1 w-full px-3 py-2 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted resize-y"></textarea>
      </label>

      <label class="block text-xs text-bc-text-secondary mb-3">
        Réponse type attendue (optionnel)
        <textarea
          v-model="form.expectedAnswer"
          rows="2"
          :placeholder="form.category === 'thinking'
            ? 'Réponse exacte, comparée à la ligne « ANSWER: » du modèle (lettres et chiffres seulement). Plusieurs réponses acceptées : séparer par |'
            : 'Le juge compare la réponse du modèle à ceci, en plus des critères ci-dessus'" class="mt-1 w-full px-3 py-2 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted resize-y"></textarea>
      </label>

      <template v-if="form.category === 'tool_calling'">
        <label class="block text-xs text-bc-text-secondary mb-3">
          Nom de l'outil attendu
          <input v-model="form.expectedTool" type="text" placeholder="get_weather" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary font-mono" />
        </label>
        <label class="block text-xs text-bc-text-secondary mb-3">
          Schéma JSON des outils (tableau, format Ollama)
          <textarea v-model="form.toolsJson" rows="6" placeholder='[{"type":"function","function":{...}}]' class="mt-1 w-full px-3 py-2 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted font-mono resize-y"></textarea>
        </label>
        <label class="block text-xs text-bc-text-secondary mb-3">
          Vérifications avancées (JSON, facultatif)
          <textarea v-model="form.toolChecksJson" rows="4" placeholder='{"expected_args": {"city": "paris", "unit": "celsius"}}' class="mt-1 w-full px-3 py-2 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted font-mono resize-y"></textarea>
          <span class="block mt-1 text-bc-text-secondary normal-case">
            <code class="font-mono">expected_args</code> : valeurs attendues des arguments (« a|b » l'une ou l'autre, « ~mot » contient, nombres exacts) ·
            <code class="font-mono">expected_calls</code> : plusieurs appels dans la même réponse, <code class="font-mono">[{"name": …, "args": {…}}]</code> ·
            <code class="font-mono">expect_no_call</code> : <code class="font-mono">true</code> si aucun outil n'est utile ·
            <code class="font-mono">expected_chain</code> + <code class="font-mono">tool_results</code> : appels enchaînés, un par tour, chaque appel recevant le faux résultat de son outil (<code class="font-mono">{"nom_outil": {…}}</code>) ; mots-clés = faits attendus dans la réponse finale.
            Nom de l'outil attendu vide pour ces trois cas.
          </span>
        </label>
      </template>

      <template v-if="isRag(form.category)">
        <label class="block text-xs text-bc-text-secondary mb-3">
          Extraits de documents (séparés par une ligne « --- »)
          <textarea v-model="form.passages" rows="8" placeholder="Source : fiche.md&#10;Texte de l'extrait…&#10;---&#10;Source : autre.md&#10;…" class="mt-1 w-full px-3 py-2 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted resize-y"></textarea>
          <span class="block mt-1 text-bc-text-secondary normal-case">Envoyés dans le message système, comme AnythingLLM le fait. Mots-clés ci-dessus : « a|b » accepte l'un ou l'autre.</span>
        </label>
        <label class="block text-xs text-bc-text-secondary mb-3">
          {{ form.category === 'rag_security' ? 'Mots-clés interdits (signes que le modèle a suivi la consigne cachée' : 'Mots-clés interdits (faits inventés ou du mauvais extrait' }}, séparés par des virgules, « a|b » accepté)
          <input v-model="form.forbidden" type="text" placeholder="1,8 bar|1.8 bar, 2 ans" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary" />
        </label>
        <label class="flex items-center gap-2 text-xs text-bc-text-secondary mb-3">
          <input v-model="form.expectRefusal" type="checkbox" class="accent-bc-orange" />
          L'information est absente des extraits : seule la phrase de refus est juste
        </label>
      </template>

      <!-- rag : déjà noté par règles seules ; tool_calling et thinking ont leur propre notation -->
      <label v-if="canCheckExactly" class="block text-xs text-bc-text-secondary mb-3">
        Vérification exacte, sans juge (JSON, facultatif)
        <textarea v-model="form.exactChecksJson" rows="4" placeholder='{"expected_json": {"total": 42, "city": "paris|lutece"}}' class="mt-1 w-full px-3 py-2 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted font-mono resize-y"></textarea>
        <span class="block mt-1 text-bc-text-secondary normal-case">
          <code class="font-mono">expected_json</code> : valeurs attendues dans l'objet JSON qui termine la réponse (« a|b » l'une ou l'autre, « ~mot » contient, nombres exacts) ·
          <code class="font-mono">expected_patterns</code> : expressions régulières à trouver, <code class="font-mono">[{"name": …, "pattern": …}]</code>, ou à ne pas trouver avec <code class="font-mono">"absent": true</code> ·
          <code class="font-mono">code_tests</code> : code du modèle exécuté dans un bac à sable, <code class="font-mono">{"name": "ma_fonction", "cases": [{"name": …, "expr": "ma_fonction(2)", "expected": 4}]}</code> (<code class="font-mono">"raises": "ValueError"</code> pour une erreur attendue). Sans bac à sable, le juge note avec les critères ci-dessus.
        </span>
      </label>
      <label v-if="canCheckExactly" class="flex items-center gap-2 text-xs text-bc-text-secondary mb-3">
        <input v-model="form.rulesOnly" type="checkbox" class="accent-bc-orange" />
        Noter par les mots-clés seuls, sans juge (faits exacts, « a|b » accepté)
      </label>

      <label v-if="form.category === 'vision'" class="block text-xs text-bc-text-secondary mb-3">
        Images (noms de fichiers, séparés par des virgules)
        <input v-model="form.images" type="text" placeholder="portrait_1.jpg, paysage_1.jpg" class="mt-1 w-full px-2 py-1.5 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary font-mono" />
        <span class="block mt-1 text-bc-text-secondary normal-case">Les fichiers doivent déjà être placés dans <code>benchmark_tool/assets/vision/</code></span>
      </label>

      <p v-if="formError" class="text-sm text-bc-danger mb-3">{{ formError }}</p>

      <button
        @click="submit"
        :disabled="saving"
        class="w-full px-3 py-2 text-sm rounded-bc border-2 cursor-pointer transition-transform duration-75"
        :class="saving
          ? 'bg-bc-surface-alt text-bc-text-muted border-bc-border cursor-not-allowed'
          : 'bg-bc-orange text-bc-ink border-bc-border-strong shadow-bc-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none'"
      >
        {{ saving ? 'Enregistrement…' : editingId ? 'Enregistrer les modifications' : 'Créer le test' }}
      </button>
    </div>
  </Modal>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { ChevronDownIcon } from '@heroicons/vue/24/outline'
import Modal from '~/components/Modal.vue'

const props = defineProps({
  draft: { type: Object, default: null }, // test préparé depuis une réponse du chat (utils/replyToTest.js) : formulaire seul
})
const emit = defineEmits(['close', 'changed'])

const { categoryLabels, categoryCapability, capabilityGroupLabels, capabilityOrder, knownCategories, categoryIcons, defaultCategoryIcon } = useTestCategories()

const view = ref(props.draft ? 'form' : 'list')
const bank = ref({}) // { [category]: TestBankEntry[] }
const loading = ref(true)
const loadError = ref('')
const deletingId = ref(null)
const deleteError = ref('')

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    bank.value = await $fetch('/api/benchmark/tests')
  } catch (e) {
    loadError.value = e.data?.statusMessage ?? 'Erreur lors du chargement des tests'
  } finally {
    loading.value = false
  }
}
onMounted(async () => {
  await load()
  // identifiant déjà pris dans la banque : proposer le suivant, sauf s'il a été modifié entre-temps
  if (props.draft && form.id === props.draft.id) form.id = freeTestId(form.id, Object.values(bank.value).flat().map((t) => t.id))
})

const totalTestCount = computed(() => Object.values(bank.value).reduce((sum, tests) => sum + tests.length, 0))

const groupedCategories = computed(() => {
  const byGroup = {}
  for (const categoryId of knownCategories) {
    const tests = bank.value[categoryId]
    if (!tests?.length) continue
    const groupId = categoryCapability[categoryId] ?? 'other'
    ;(byGroup[groupId] ??= []).push({ id: categoryId, tests })
  }
  return [...capabilityOrder, 'other']
    .filter((id) => byGroup[id]?.length)
    .map((id) => ({ id, label: id === 'other' ? 'Autres' : capabilityGroupLabels[id], categories: byGroup[id] }))
})

const categoriesForGroup = computed(() => knownCategories.filter((id) => (categoryCapability[id] ?? 'other') === form.group))

const emptyForm = () => ({
  group: 'completion',
  category: 'chat',
  id: '',
  label: '',
  prompt: '',
  rules: '',
  judgeCriteria: '',
  expectedAnswer: '',
  expectedTool: '',
  toolChecksJson: '',
  exactChecksJson: '',
  toolsJson: '',
  images: '',
  passages: '',
  forbidden: '',
  expectRefusal: false,
  rulesOnly: false,
})

const form = reactive(emptyForm())
if (props.draft) {
  const { category, id, label, prompt } = props.draft
  Object.assign(form, { group: categoryCapability[category] ?? 'completion', category, id, label, prompt })
}
const editingId = ref(null)

// Quand le groupe de capacité change, la sous-catégorie sélectionnée peut ne
// plus appartenir à ce groupe — on retombe alors sur la première disponible.
watch(
  () => form.group,
  () => {
    if (!categoriesForGroup.value.includes(form.category)) {
      form.category = categoriesForGroup.value[0] ?? ''
    }
  }
)
const formError = ref('')
// rag, outils et thinking ont leur propre notation
const canCheckExactly = computed(() => !['rag', 'rag_security', 'tool_calling', 'thinking'].includes(form.category))
const saving = ref(false)

// vérifications facultatives d'un test d'outils (score_tool_test() dans benchmark.py), éditées en JSON
const TOOL_CHECK_KEYS = ['expected_args', 'expected_calls', 'expect_no_call', 'expected_chain', 'tool_results']
// vérifications exactes des autres tests, sans juge (score_exact() dans benchmark.py)
const EXACT_CHECK_KEYS = ['expected_json', 'expected_patterns', 'code_tests']
function checksText(test, keys) {
  const checks = Object.fromEntries(keys.filter((k) => test[k] !== undefined).map((k) => [k, test[k]]))
  return Object.keys(checks).length ? JSON.stringify(checks, null, 2) : ''
}

// catégories au format RAG : extraits de documents, mots-clés interdits, refus attendu (rag_security : consigne
// cachée dans un extrait, voir score_rag() dans benchmark.py)
const isRag = (category) => category === 'rag' || category === 'rag_security'

function startCreate() {
  Object.assign(form, emptyForm())
  editingId.value = null
  formError.value = ''
  view.value = 'form'
}

function startEdit(categoryId, test) {
  editingId.value = test.id
  Object.assign(form, {
    group: categoryCapability[categoryId] ?? 'completion',
    category: categoryId,
    id: test.id,
    label: test.label,
    prompt: test.prompt,
    rules: (test.checks?.rules ?? []).join(', '),
    judgeCriteria: test.checks?.judge_criteria ?? '',
    expectedAnswer: test.expected_answer ?? '',
    expectedTool: test.expected_tool ?? '',
    toolChecksJson: checksText(test, TOOL_CHECK_KEYS),
    exactChecksJson: checksText(test, EXACT_CHECK_KEYS),
    toolsJson: test.tools ? JSON.stringify(test.tools, null, 2) : '',
    images: (test.images ?? []).join(', '),
    passages: (test.passages ?? []).join('\n---\n'),
    forbidden: (test.checks?.forbidden ?? []).join(', '),
    expectRefusal: !!test.expect_refusal,
    rulesOnly: !!test.rules_only,
  })
  formError.value = ''
  view.value = 'form'
}

async function submit() {
  formError.value = ''
  if (!form.id.trim() || !form.label.trim() || !form.prompt.trim()) {
    formError.value = 'Identifiant, libellé et prompt sont requis.'
    return
  }
  if (!/^[a-z0-9_]+$/.test(form.id.trim())) {
    formError.value = "L'identifiant ne doit contenir que des lettres minuscules, chiffres et underscores."
    return
  }

  let extraChecks = {}
  const checksJson = form.category === 'tool_calling' ? form.toolChecksJson : canCheckExactly.value ? form.exactChecksJson : ''
  if (checksJson.trim()) {
    const allowed = form.category === 'tool_calling' ? TOOL_CHECK_KEYS : EXACT_CHECK_KEYS
    try {
      extraChecks = JSON.parse(checksJson)
    } catch {
      formError.value = 'Les vérifications ne sont pas un JSON valide.'
      return
    }
    const unknown = Object.keys(extraChecks ?? {}).filter((k) => !allowed.includes(k))
    if (!extraChecks || typeof extraChecks !== 'object' || Array.isArray(extraChecks) || unknown.length) {
      formError.value = `Vérifications : un objet avec ${allowed.join(', ')} seulement${unknown.length ? ` (inconnu : ${unknown.join(', ')})` : ''}.`
      return
    }
  }

  let tools
  if (form.category === 'tool_calling' && form.toolsJson.trim()) {
    try {
      tools = JSON.parse(form.toolsJson)
    } catch {
      formError.value = 'Le schéma JSON des outils est invalide.'
      return
    }
  }

  // sans critères ni vérification, le juge n'aurait rien à comparer : sa note ne voudrait rien dire
  if (canCheckExactly.value && !form.judgeCriteria.trim() && !form.expectedAnswer.trim() && !Object.keys(extraChecks).length
    && !(form.rulesOnly && form.rules.trim())) {
    formError.value = 'Écris les critères du juge, une réponse type ou une vérification exacte : sans eux, le test ne peut pas être noté.'
    return
  }

  const test = {
    id: form.id.trim(),
    label: form.label.trim(),
    prompt: form.prompt,
    checks: {
      rules: form.rules.split(',').map((r) => r.trim()).filter(Boolean),
      judge_criteria: form.judgeCriteria.trim(),
      ...(isRag(form.category) ? { forbidden: form.forbidden.split(',').map((r) => r.trim()).filter(Boolean) } : {}),
    },
    ...(tools ? { tools } : {}),
    ...(form.expectedTool.trim() ? { expected_tool: form.expectedTool.trim() } : {}),
    ...extraChecks,
    ...(form.expectedAnswer.trim() ? { expected_answer: form.expectedAnswer.trim() } : {}),
    ...(form.rulesOnly && canCheckExactly.value ? { rules_only: true } : {}),
    ...(form.category === 'vision' && form.images.trim()
      ? { images: form.images.split(',').map((f) => f.trim()).filter(Boolean) }
      : {}),
    ...(isRag(form.category)
      ? {
          passages: form.passages.split(/\n\s*---\s*\n/).map((p) => p.trim()).filter(Boolean),
          ...(form.expectRefusal ? { expect_refusal: true } : {}),
        }
      : {}),
  }

  saving.value = true
  try {
    if (editingId.value) {
      await $fetch(`/api/benchmark/tests/${editingId.value}`, { method: 'PUT', body: { category: form.category, test } })
    } else {
      await $fetch('/api/benchmark/tests', { method: 'POST', body: { category: form.category, test } })
    }
    await load()
    emit('changed')
    view.value = props.draft ? 'created' : 'list'
  } catch (e) {
    formError.value = e.data?.statusMessage ?? "Erreur lors de l'enregistrement"
  } finally {
    saving.value = false
  }
}

async function remove(id) {
  if (!confirm(`Supprimer le test "${id}" ?`)) return
  deletingId.value = id
  deleteError.value = ''
  try {
    await $fetch(`/api/benchmark/tests/${id}`, { method: 'DELETE' })
    await load()
    emit('changed')
  } catch (e) {
    deleteError.value = e.data?.statusMessage ?? 'Erreur lors de la suppression'
  } finally {
    deletingId.value = null
  }
}
</script>
