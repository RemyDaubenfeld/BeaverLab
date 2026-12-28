<template>
  <!-- Onglet Général : fournisseurs (Ollama + ceux ajoutés, le global) et modèle de chat par défaut.
       novalidate : la validation native des champs n'est pas utilisée, c'est le serveur qui valide (PUT /api/settings) -->
  <form class="space-y-5" novalidate @submit.prevent="save('general')">
    <!-- Fournisseurs : Ollama (toujours là) + ceux ajoutés ; le global est celui utilisé partout par défaut -->
    <div>
      <p class="block text-sm text-bc-text-secondary mb-1">Fournisseurs</p>
      <div class="overflow-x-auto rounded-bc border border-bc-border">
        <table class="w-full text-sm border-collapse">
          <thead>
            <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
              <th class="py-1.5 px-3 font-medium">Global</th>
              <th class="py-1.5 px-3 font-medium">Nom</th>
              <th class="py-1.5 px-3 font-medium">Type</th>
              <th class="py-1.5 px-3 font-medium">Adresse</th>
              <th class="py-1.5 px-3 font-medium">État</th>
              <th class="py-1.5 px-3 font-medium"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in providerRows" :key="p.id" class="border-b border-bc-border last:border-b-0">
              <td class="py-1.5 px-3"><input v-model="form.global_provider" type="radio" name="global-provider" :value="p.id" class="accent-bc-orange" :aria-label="`${p.name} comme fournisseur global`" /></td>

              <!-- modification en ligne : Entrée valide, Échap annule (sans enregistrer le formulaire) -->
              <template v-if="editing === p.id">
                <td class="py-1.5 px-3" @keydown.enter.prevent="applyEdit" @keydown.esc="editing = null">
                  <span v-if="p.fixed" class="text-bc-text-primary">{{ p.name }}</span>
                  <input v-else v-model="edit.name" type="text" aria-label="Nom du fournisseur" class="w-36 px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
                </td>
                <td class="py-1.5 px-3 text-xs text-bc-text-secondary" @keydown.enter.prevent="applyEdit" @keydown.esc="editing = null">
                  <span v-if="p.fixed">{{ PROVIDER_TYPE_LABELS[p.type] }}</span>
                  <select v-else v-model="edit.type" aria-label="Type du fournisseur" title="Le type dit à la WebUI comment parler au serveur" class="block px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary focus:outline-none focus:border-bc-orange">
                    <option v-for="t in ADDABLE_TYPES" :key="t" :value="t">{{ PROVIDER_TYPE_LABELS[t] }}</option>
                  </select>
                  <input v-if="!p.fixed && edit.type !== 'cloud'" v-model.trim="edit.container" type="text" placeholder="conteneur" aria-label="Conteneur Docker (facultatif)" class="mt-1 block w-36 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
                </td>
                <td class="py-1.5 px-3" @keydown.enter.prevent="applyEdit" @keydown.esc="editing = null">
                  <input v-model.trim="edit.url" type="url" :placeholder="p.fixed ? defaults.ollama_url : URL_PLACEHOLDERS[edit.type]" :title="p.fixed ? '' : TYPE_HINTS[edit.type]" aria-label="Adresse du fournisseur" class="w-56 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
                  <!-- clé API : jamais affichée (le navigateur ne la reçoit pas) ; vide = garder celle enregistrée -->
                  <template v-if="!p.fixed">
                    <input
                      v-model.trim="edit.api_key" type="password" autocomplete="new-password" :disabled="edit.removeKey"
                      :placeholder="hasKey(p) ? 'clé enregistrée (vide = la garder)' : 'clé API (facultatif)'" aria-label="Clé API du fournisseur"
                      class="mt-1 block w-56 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange disabled:opacity-40"
                    />
                    <label v-if="hasKey(p)" class="mt-1 flex items-center gap-1.5 text-xs text-bc-text-secondary cursor-pointer select-none">
                      <input v-model="edit.removeKey" type="checkbox" class="accent-bc-orange" /> retirer la clé
                    </label>
                  </template>
                </td>
                <td class="py-1.5 px-3 text-xs">
                  <button type="button" @click="testEdit(p)" :disabled="editTesting" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">{{ editTesting ? 'Test…' : 'Tester' }}</button>
                  <span v-if="editTest" class="ml-2" :class="editTest.ok ? 'text-bc-green' : 'text-bc-danger'">{{ editTest.ok ? `✓ ${editTest.version}` : editTest.message }}</span>
                  <span v-if="editError" class="ml-2 text-bc-danger">{{ editError }}</span>
                </td>
                <td class="py-1.5 px-3 text-xs whitespace-nowrap">
                  <button type="button" @click="applyEdit" class="mr-3 text-bc-green hover:underline cursor-pointer">OK</button>
                  <button type="button" @click="editing = null" class="text-bc-text-secondary hover:underline cursor-pointer">Annuler</button>
                </td>
              </template>

              <template v-else>
                <td class="py-1.5 px-3 text-bc-text-primary">{{ p.name }}</td>
                <td class="py-1.5 px-3 text-xs text-bc-text-secondary">{{ PROVIDER_TYPE_LABELS[kindOf(p)] }}<span v-if="p.container" class="font-mono"> · {{ p.container }}</span></td>
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary">
                  {{ p.url }}
                  <span v-if="hasKey(p)" class="ml-1 font-sans text-bc-text-secondary" title="Envoyée à chaque requête (Authorization: Bearer) ; enregistrée sur cette machine seulement, jamais renvoyée au navigateur">· clé API</span>
                </td>
                <td class="py-1.5 px-3 text-xs">
                  <span v-if="p.changed" class="text-bc-warning">à enregistrer</span>
                  <span v-else-if="providerStatus[p.id]" :class="providerStatus[p.id].ok ? 'text-bc-green' : 'text-bc-danger'">{{ providerStatus[p.id].ok ? `✓ ${providerStatus[p.id].version}` : 'injoignable' }}</span>
                </td>
                <td class="py-1.5 px-3 text-xs whitespace-nowrap">
                  <button type="button" @click="startEdit(p)" class="mr-3 text-bc-text-secondary hover:text-bc-text-primary hover:underline cursor-pointer">Modifier</button>
                  <span v-if="p.fixed" class="text-bc-text-secondary" title="Les modèles sont stockés et gérés dans Ollama, et le juge du benchmark y tourne">toujours présent</span>
                  <button
                    v-else
                    type="button"
                    @click="removeProvider(p.id)"
                    :disabled="!!removeBlocker(p)"
                    :title="removeBlocker(p) || 'Supprimé à l\'enregistrement ; ses résultats restent au Comparatif'"
                    class="text-bc-danger/80 hover:text-bc-danger disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Supprimer
                  </button>
                </td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Ajout d'un fournisseur : replié derrière un bouton ; Entrée ajoute (sans enregistrer tout le formulaire), Échap ferme -->
      <button v-if="!adding" type="button" @click="openAdd" class="mt-2 text-xs text-bc-danger/80 hover:text-bc-danger disabled:opacity-40 cursor-pointer">
        + Ajouter un fournisseur
      </button>
      <div v-else class="mt-2 rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2" @keydown.enter.prevent="addProvider" @keydown.esc="closeAdd">
        <div class="flex flex-wrap items-end gap-2">
          <label class="text-xs text-bc-text-secondary">
            <span class="block mb-0.5">Nom</span>
            <input ref="draftNameInput" v-model="draft.name" type="text" placeholder="ex. llama.cpp" class="w-36 px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
          </label>
          <label class="text-xs text-bc-text-secondary">
            <span class="block mb-0.5">Type</span>
            <select v-model="draft.type" class="px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange">
              <option v-for="t in ADDABLE_TYPES" :key="t" :value="t">{{ PROVIDER_TYPE_LABELS[t] }}</option>
            </select>
          </label>
          <label class="text-xs text-bc-text-secondary">
            <span class="block mb-0.5">Adresse</span>
            <input v-model.trim="draft.url" type="url" :placeholder="URL_PLACEHOLDERS[draft.type]" :title="TYPE_HINTS[draft.type]" class="w-56 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
          </label>
          <label v-if="draft.type !== 'cloud'" class="text-xs text-bc-text-secondary">
            <span class="block mb-0.5">Conteneur Docker <span class="text-bc-text-muted">(facultatif)</span></span>
            <input v-model.trim="draft.container" type="text" placeholder="ex. llama-server" class="w-40 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
          </label>
          <label class="text-xs text-bc-text-secondary">
            <span class="block mb-0.5">Clé API <span class="text-bc-text-muted">(facultatif)</span></span>
            <input v-model.trim="draft.api_key" type="password" autocomplete="new-password" class="w-52 font-mono px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border text-sm text-bc-text-primary placeholder-bc-text-muted focus:outline-none focus:border-bc-orange" />
          </label>
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" @click="testDraft" :disabled="draftTesting || !draft.url" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">{{ draftTesting ? 'Test…' : 'Tester' }}</button>
          <button type="button" @click="addProvider" class="px-3 py-1 text-xs rounded-bc border-2 border-bc-border-strong bg-bc-surface text-bc-text-secondary shadow-bc-hard-sm transition-transform duration-75 hover:bg-bc-surface-alt active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50">Ajouter</button>
          <button type="button" @click="closeAdd" class="text-xs text-bc-text-secondary hover:underline cursor-pointer">Annuler</button>
          <span v-if="draftTest" class="text-xs" :class="draftTest.ok ? 'text-bc-green' : 'text-bc-danger'">{{ draftTest.ok ? `✓ ${draft.type === 'llamacpp' ? 'llama.cpp ' : ''}${draftTest.version}` : draftTest.message }}</span>
          <span v-if="draftError" class="text-xs text-bc-danger">{{ draftError }}</span>
        </div>
        <p v-if="draft.type === 'cloud'" class="mt-2 text-xs leading-relaxed text-bc-text-secondary">
          Adresse de l'API telle que le service la donne, version comprise (ex. <span class="font-mono">https://openrouter.ai/api/v1</span>,
          <span class="font-mono">https://api.groq.com/openai/v1</span>, <span class="font-mono">https://&lt;tunnel&gt;/v1</span>).
          Les conversations et les tests partent chez ce service. Une fois enregistré, choisir ses modèles et leurs capacités dans son onglet.
        </p>
      </div>
      <p class="mt-1 text-xs text-bc-text-secondary">
        Ajouts et suppressions ne comptent qu'après « Enregistrer ».
      </p>
    </div>

    <!-- Modèle de chat par défaut -->
    <div>
      <label for="set-chat-model" class="block text-sm text-bc-text-secondary mb-1">Modèle de chat par défaut</label>
      <!-- un modèle par défaut PAR FOURNISSEUR : la liste montre celui du fournisseur global coché ci-dessus -->
      <select
        id="set-chat-model"
        v-model="defaultChat"
        class="w-80 max-w-full px-2 py-1 rounded-bc bg-bc-surface-alt border border-bc-border font-mono text-sm text-bc-text-primary focus:outline-none focus:border-bc-orange"
      >
        <option value="">Aucun (voir ci-dessous)</option>
        <option v-if="defaultChatMissing" :value="defaultChat" disabled>{{ defaultChat }} (absent)</option>
        <option v-for="m in globalChatModels" :key="m" :value="m">{{ m }}</option>
      </select>
      <p v-if="defaultChatMissing" class="mt-1 text-xs text-bc-warning">
        « {{ defaultChat }} » n'existe plus : la WebUI choisira comme s'il n'y avait pas de modèle par défaut.
      </p>
      <p class="mt-1 text-xs text-bc-text-secondary">
        Un modèle par défaut par fournisseur, parmi ceux du fournisseur global (les seuls proposés dans la page WebUI
        et le Benchmark) : en changeant de fournisseur global, on retrouve celui qu'on avait choisi pour lui. Choisi à
        l'ouverture de la page WebUI ; aucun : dans Ollama le modèle déjà chargé, sinon le premier de la liste. « Nouvelle conversation » garde
        ensuite le modèle de la conversation en cours ; il reste modifiable dans chaque conversation.
      </p>
    </div>

    <SettingsSaveButton tab="general" />
  </form>
</template>

<script setup>
import { ref, reactive, computed, nextTick, onMounted } from 'vue'

const { form, saved, defaults, providerStatus, save, hasKey, providerBody } = useSettingsForm()
const { modelList } = useModels()

// --- Modèle de chat par défaut ----------------------------------------------------------------
// modèles qui savent générer du texte (pas les modèles d'embedding)
const chatModels = computed(() => (modelList.value ?? []).filter((m) => m.capabilities?.includes('completion')))
// modèle de chat par défaut : modèles du fournisseur global choisi dans le formulaire (Ollama, ou les presets d'un
// fournisseur ENREGISTRÉ, /api/chat/provider-models) — la page WebUI ne propose que ceux-là
const providerChatModels = ref(null) // null = pas encore lus
async function loadProviderChatModels() {
  try {
    providerChatModels.value = await $fetch('/api/chat/provider-models')
  } catch {
    providerChatModels.value = []
  }
}
const globalChatModels = computed(() => {
  const global = form.value?.global_provider ?? 'ollama'
  if (global === 'ollama') return chatModels.value.map((m) => m.name)
  const group = (providerChatModels.value ?? []).find((g) => g.provider === global)
  return (group?.models ?? []).filter((m) => m.capabilities.includes('completion')).map((m) => m.preset)
})
// modèle par défaut du fournisseur global coché ('' = aucun) : lu et écrit dans default_chat_models
const defaultChat = computed({
  get: () => form.value?.default_chat_models[form.value.global_provider] ?? '',
  set: (value) => {
    const models = { ...form.value.default_chat_models }
    if (value) models[form.value.global_provider] = value
    else delete models[form.value.global_provider]
    form.value.default_chat_models = models
  },
})
const defaultChatMissing = computed(() => {
  const v = defaultChat.value
  const global = form.value?.global_provider ?? 'ollama'
  const listLoaded = global === 'ollama' ? !!modelList.value : providerChatModels.value !== null
  return !!v && listLoaded && !globalChatModels.value.includes(v)
})

onMounted(loadProviderChatModels)

// un fournisseur ne se supprime pas s'il sert ailleurs dans les réglages (raison affichée au survol)
function removeBlocker(p) {
  if (form.value.global_provider === p.id) return 'Fournisseur global : en choisir un autre avant de le supprimer'
  return ''
}

// --- Fournisseurs (étape 4bis) -----------------------------------------------------------------
// Ollama est toujours là (stockage et gestion des modèles, juge du benchmark) : seule son adresse se modifie.
// Les fournisseurs ajoutés sont modifiés dans le formulaire et enregistrés avec le bouton de l'onglet,
// comme les autres réglages (une suppression n'est donc définitive qu'à l'enregistrement).
const PROVIDER_TYPE_LABELS = { ollama: 'Ollama', llamacpp: 'llama.cpp', openai: 'Compatible OpenAI', cloud: 'Service en ligne' }
// types qu'on peut ajouter (PROVIDER_TYPES de settings.service.ts) ; llama.cpp = llama-server en mode routeur (presets
// synchronisés avec Ollama) ; compatible OpenAI = tout autre serveur à l'API OpenAI (Strata, LM Studio, vLLM…)
// « Service en ligne » n'est pas un type pour le serveur : c'est un fournisseur compatible OpenAI marqué cloud
// (requêtes standard, rien sur la carte graphique, modèles choisis à la main) — d'où kindOf() / fromKind()
const ADDABLE_TYPES = ['llamacpp', 'openai', 'cloud']
const TYPE_HINTS = {
  llamacpp: 'llama-server en mode routeur : presets de models.ini, synchronisés avec les modèles d\'Ollama',
  openai: 'Serveur à l\'API OpenAI (/v1/models, /v1/chat/completions) : Strata, LM Studio, vLLM… Modèles servis tels quels',
  cloud: 'Service en ligne à l\'API OpenAI (OpenRouter, Groq, Mistral, tunnel vers Kaggle…) : adresse de l\'API avec sa version',
}
const URL_PLACEHOLDERS = { llamacpp: 'http://localhost:11435', openai: 'http://localhost:11436', cloud: 'https://openrouter.ai/api/v1' }
const kindOf = (p) => (p.cloud ? 'cloud' : p.type)
const fromKind = (kind) => (kind === 'cloud' ? { type: 'openai', cloud: true } : { type: kind, cloud: false })
const EMPTY_DRAFT = { name: '', type: 'llamacpp', url: '', container: '', api_key: '' }
const draft = reactive({ ...EMPTY_DRAFT })
const adding = ref(false) // formulaire d'ajout ouvert
const draftNameInput = ref(null)
const draftError = ref('')
const draftTest = ref(null)
const draftTesting = ref(false)

// identifiant tiré du nom (« llama.cpp GPU » → « llama-cpp-gpu »), rendu unique
function providerId(name) {
  const base = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'fournisseur'
  const taken = new Set(['ollama', ...form.value.providers.map((p) => p.id)])
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

async function testDraft() {
  draftTesting.value = true
  draftTest.value = null
  try {
    draftTest.value = await $fetch('/api/settings/test-provider', { method: 'POST', body: { ...fromKind(draft.type), url: draft.url, api_key: draft.api_key } })
  } catch (e) {
    draftTest.value = { ok: false, message: e?.data?.statusMessage ?? 'URL invalide' }
  } finally {
    draftTesting.value = false
  }
}

function addProvider() {
  draftError.value = ''
  if (!draft.name.trim() || !draft.url.trim()) {
    draftError.value = 'Nom et adresse sont requis.'
    return
  }
  const { type, cloud } = fromKind(draft.type)
  form.value.providers.push({ id: providerId(draft.name), name: draft.name.trim(), type, cloud, url: draft.url.trim(), container: cloud ? '' : draft.container.trim(),
    has_api_key: false, api_key: draft.api_key || undefined })
  closeAdd()
}

function openAdd() {
  adding.value = true
  nextTick(() => draftNameInput.value?.focus())
}

function closeAdd() {
  adding.value = false
  Object.assign(draft, EMPTY_DRAFT)
  draftTest.value = null
  draftError.value = ''
}

function removeProvider(id) {
  form.value.providers = form.value.providers.filter((p) => p.id !== id)
}

// lignes du tableau : Ollama (fixe : seule son adresse se modifie) puis les fournisseurs ajoutés ; `changed` = pas
// encore enregistré tel quel (ajout ou modification en attente d'« Enregistrer »)
const providerRows = computed(() => {
  const savedList = saved.value?.providers ?? []
  const same = (p) => JSON.stringify(savedList.find((q) => q.id === p.id)) === JSON.stringify(providerBody(p))
  return [
    { id: 'ollama', name: 'Ollama', type: 'ollama', url: form.value.ollama_url || defaults.value.ollama_url, container: null, fixed: true,
      changed: (form.value.ollama_url || null) !== (saved.value?.ollama_url ?? null) },
    ...form.value.providers.map((p) => ({ ...p, fixed: false, changed: !same(p) })),
  ]
})

const editing = ref(null) // id de la ligne en cours de modification
const edit = reactive({ name: '', type: 'llamacpp', url: '', container: '', api_key: '', removeKey: false })
const editTest = ref(null)
const editTesting = ref(false)
const editError = ref('')

function startEdit(row) {
  editing.value = row.id
  Object.assign(edit, { name: row.name, type: row.fixed ? row.type : kindOf(row), url: row.fixed ? form.value.ollama_url : row.url, container: row.container ?? '', api_key: '', removeKey: false })
  editTest.value = null
  editError.value = ''
}

async function testEdit(row) {
  editTesting.value = true
  editTest.value = null
  try {
    // clé : celle tapée, sinon celle en attente d'enregistrement, sinon (id) celle enregistrée ; « retirer » = test sans clé
    const body = { ...(row.fixed ? { type: 'ollama' } : fromKind(edit.type)), url: edit.url || (row.fixed ? defaults.value.ollama_url : '') }
    if (!row.fixed && !edit.removeKey) Object.assign(body, { api_key: edit.api_key || row.api_key || '', id: row.id })
    editTest.value = await $fetch('/api/settings/test-provider', { method: 'POST', body })
  } catch (e) {
    editTest.value = { ok: false, message: e?.data?.statusMessage ?? 'URL invalide' }
  } finally {
    editTesting.value = false
  }
}

// reporte la modification dans le formulaire (enregistrée avec le bouton « Enregistrer », comme le reste) ;
// l'identifiant ne change pas, même si le nom change : l'adresse de l'onglet du fournisseur reste la même
function applyEdit() {
  editError.value = ''
  if (editing.value === 'ollama') {
    form.value.ollama_url = edit.url // vide = adresse par défaut
  } else {
    if (!edit.name.trim() || !edit.url) {
      editError.value = 'Nom et adresse sont requis.'
      return
    }
    const p = form.value.providers.find((q) => q.id === editing.value)
    const { type, cloud } = fromKind(edit.type)
    Object.assign(p, { name: edit.name.trim(), type, cloud, url: edit.url, container: cloud ? '' : edit.container })
    if (edit.removeKey) p.api_key = p.has_api_key ? '' : undefined
    else if (edit.api_key) p.api_key = edit.api_key
  }
  editing.value = null
}
</script>
