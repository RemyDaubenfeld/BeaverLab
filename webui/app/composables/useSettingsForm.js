import { ref, reactive } from 'vue'

// Formulaire des réglages de la WebUI (page Paramétrage), partagé par les onglets Général et Benchmark
// (components/settings/) : les deux éditent le même fichier, webui/.data/settings.json.
// État au niveau du module, comme useChat.js : chaque onglet appelle useSettingsForm() et voit le même formulaire.
// La page relit les réglages à chaque ouverture (loadSettings), une modification non enregistrée ne survit donc
// pas à un changement de page.

const form = ref(null) // réglages en cours de modification (voir loadSettings)
const saved = ref(null) // dernier état enregistré, au format du PUT
const defaults = ref({}) // valeurs utilisées quand un réglage est vide (GET /api/settings → defaults)
const customOptions = ref(false) // décoché = benchmark_options null (défauts de lib/config.py)
const modelValue = reactive({ temperature: false, num_ctx: false, seed: false }) // « valeur du modèle » (seed : aléatoire) → null
const saving = ref(false)
const saveStatus = ref(null) // { tab, message, error } : affiché seulement dans l'onglet enregistré
const providerStatus = ref({}) // id → { ok, version?, message? } : état de chaque fournisseur ENREGISTRÉ

// Champs enregistrés par chaque onglet. PUT /api/settings remplace tout le fichier : on envoie les réglages
// enregistrés (`saved`), où seuls les champs de l'onglet courant prennent la valeur du formulaire. Une modification
// laissée dans un autre onglet n'est donc pas enregistrée à son insu ; elle reste dans le formulaire, signalée par
// un point sur son onglet.
const TAB_FIELDS = {
  general: ['ollama_url', 'default_chat_models', 'providers', 'global_provider'],
  benchmark: ['default_judge', 'benchmark_options'],
}

// Clé API d'un fournisseur du formulaire. Le navigateur ne reçoit jamais la clé enregistrée, seulement has_api_key ;
// api_key n'existe que si elle change : texte = nouvelle clé, '' = clé retirée, absente = clé enregistrée gardée.
const hasKey = (p) => (p.api_key !== undefined ? !!p.api_key : !!p.has_api_key)

// un fournisseur au format du PUT (api_key seulement si elle change : voir hasKey)
// (cloud : service en ligne, type openai seulement ; ses modèles choisis ne passent pas par ici, le serveur les garde)
const providerBody = (p) => ({ id: p.id, name: p.name, type: p.type, url: p.url, container: p.cloud ? null : p.container || null,
  ...(p.type === 'openai' && p.cloud ? { cloud: true } : {}),
  ...(p.api_key !== undefined ? { api_key: p.api_key } : {}) })

// le formulaire au format du PUT (null = « valeur par défaut »)
function formBody() {
  const o = form.value.benchmark_options
  return {
    ollama_url: form.value.ollama_url || null,
    default_judge: form.value.default_judge || null,
    // tri des clés : l'ordre ne doit pas compter dans la comparaison « non enregistré »
    default_chat_models: Object.fromEntries(Object.entries(form.value.default_chat_models).sort()),
    providers: form.value.providers.map(providerBody),
    global_provider: form.value.global_provider === 'ollama' ? null : form.value.global_provider,
    benchmark_options: customOptions.value
      ? { temperature: modelValue.temperature ? null : o.temperature, num_ctx: modelValue.num_ctx ? null : o.num_ctx, num_predict: o.num_predict,
          seed: modelValue.seed ? null : o.seed }
      : null,
  }
}

const pick = (body, fields) => Object.fromEntries(fields.map((f) => [f, body[f]]))
const isDirty = (tabId) => !!form.value && !!saved.value
  && JSON.stringify(pick(formBody(), TAB_FIELDS[tabId])) !== JSON.stringify(pick(saved.value, TAB_FIELDS[tabId]))

async function loadSettings() {
  const { settings, defaults: d } = await $fetch('/api/settings')
  defaults.value = d
  const opts = settings.benchmark_options ?? d.benchmark_options ?? { temperature: 0.2, num_ctx: 8192, num_predict: 1024 }
  form.value = {
    ollama_url: settings.ollama_url ?? '',
    default_judge: settings.default_judge ?? '',
    default_chat_models: { ...(settings.default_chat_models ?? {}) },
    providers: (settings.providers ?? []).map((p) => ({ ...p, container: p.container ?? '' })),
    global_provider: settings.global_provider ?? 'ollama',
    // seed absente (réglages enregistrés avant son ajout) → défaut de lib/config.py
    benchmark_options: { temperature: opts.temperature ?? 0.2, num_ctx: opts.num_ctx ?? 8192, num_predict: opts.num_predict, seed: opts.seed ?? d.benchmark_options?.seed ?? 42 },
  }
  customOptions.value = !!settings.benchmark_options
  modelValue.temperature = opts.temperature == null
  modelValue.num_ctx = opts.num_ctx == null
  modelValue.seed = opts.seed === null
  // référence des points « non enregistré » : le formulaire tel que chargé (mêmes conversions que l'envoi)
  saved.value = formBody()
  saveStatus.value = null
  checkProviders()
}

// état de chaque fournisseur ENREGISTRÉ (un fournisseur pas encore enregistré n'a pas d'état : « à enregistrer »)
async function checkProviders() {
  const list = [{ id: 'ollama', type: 'ollama', url: saved.value.ollama_url || defaults.value.ollama_url }, ...(saved.value.providers ?? [])]
  const results = await Promise.all(list.map((p) =>
    $fetch('/api/settings/test-provider', { method: 'POST', body: { type: p.type, url: p.url, id: p.id, cloud: !!p.cloud } }).catch(() => ({ ok: false, message: 'URL invalide' }))))
  providerStatus.value = Object.fromEntries(list.map((p, i) => [p.id, results[i]]))
}

export function useSettingsForm() {
  const { refresh: refreshModels } = useModels()
  const { refresh: refreshStatus } = useOllamaStatus()

  async function save(tabId) {
    saving.value = true
    saveStatus.value = null
    const body = { ...saved.value, ...pick(formBody(), TAB_FIELDS[tabId]) }
    try {
      const res = await $fetch('/api/settings', { method: 'PUT', body })
      if (tabId === 'general') {
        // les clés envoyées sont enregistrées : le formulaire ne garde que has_api_key (la clé ne reste pas dans la page)
        for (const p of form.value.providers) {
          p.has_api_key = !!res.settings.providers.find((q) => q.id === p.id)?.has_api_key
          delete p.api_key
        }
        body.providers = form.value.providers.map(providerBody)
      }
      saved.value = body
      saveStatus.value = { tab: tabId, message: 'Réglages enregistrés.', error: false }
      // l'URL d'Ollama ou le fournisseur global ont pu changer : tout ce qui en dépend est rafraîchi (allSettled : si
      // la nouvelle URL ne répond pas, les réglages sont quand même enregistrés — la barre latérale affichera « hors ligne »)
      if (tabId === 'general') await Promise.allSettled([refreshModels(), refreshStatus(), checkProviders()])
    } catch (e) {
      saveStatus.value = { tab: tabId, message: e?.data?.statusMessage ?? 'Échec de l\'enregistrement.', error: true }
    } finally {
      saving.value = false
    }
  }

  return {
    form, saved, defaults, customOptions, modelValue, saving, saveStatus, providerStatus,
    loadSettings, save, isDirty, hasKey, providerBody,
  }
}
