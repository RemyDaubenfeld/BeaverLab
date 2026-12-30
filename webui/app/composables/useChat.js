import { ref, computed, reactive } from 'vue'
import { latestLeaf, threadOf, variantsOf, withoutBranch } from '#shared/messageTree'

// État du chat manuel (page WebUI), au niveau du module comme useBenchmarkRun.js : une réponse en cours de
// génération continue de s'afficher si on change de page et qu'on revient (le flux HTTP n'est pas coupé par
// la navigation, seulement par « Arrêter »).
//
// Une conversation est construite ici puis enregistrée EN ENTIER côté serveur (PUT) après chaque réponse —
// le serveur ne garde aucun état entre deux requêtes.

const conversations = ref([]) // résumés { id, title, model, message_count, updated_at }
const conversation = ref(null) // conversation ouverte (voir newConversation)
const streaming = ref(false)
const errorMessage = ref('')
// Les messages forment un arbre (shared/messageTree.ts) : `messages` les contient tous, dans l'ordre d'ajout ;
// `thread` est le fil affiché, du début jusqu'à `conversation.leaf`. Lui seul est montré et envoyé au modèle :
// pour « le dernier message », lire la fin de `thread`, jamais celle de `messages`.
const thread = computed(() => (conversation.value ? threadOf(conversation.value.messages, conversation.value.leaf) : []))
let abortController = null
// Le modèle de la conversation lit-il les images ? Tenu à jour par useChatModel.js (capacité « vision »)
const canSeeImages = ref(false)

// Requête brute de chaque réponse générée dans cette session : { request: corps envoyé à Ollama, done: dernier
// morceau de sa réponse }. Gardée en mémoire seulement (clé : l'id du message), pas enregistrée avec la conversation :
// le corps contient tout l'historique, l'enregistrer à chaque réponse ferait grossir le fichier au carré.
const rawExchanges = reactive(new Map())

// Modèles des fournisseurs ajoutés (presets llama.cpp…), par fournisseur : [{ provider, provider_name, models, error? }].
// Ceux d'Ollama viennent de useModels(). Une conversation garde l'id de son fournisseur ('ollama' par défaut).
const providerGroups = ref([])
const OLLAMA = 'ollama'

async function loadProviderModels() {
  try {
    providerGroups.value = await $fetch('/api/chat/provider-models')
  } catch {
    providerGroups.value = []
  }
}

/** Nom affiché d'un fournisseur (id inconnu, par ex. supprimé : l'id lui-même). */
function providerName(id) {
  if (!id || id === OLLAMA) return 'Ollama'
  return providerGroups.value.find((g) => g.provider === id)?.provider_name ?? id
}

// Moteur d'un fournisseur : 'ollama', 'llamacpp', 'openai' ou 'cloud' (service en ligne)
function engineOf(id) {
  if (id === OLLAMA) return OLLAMA
  const group = providerGroups.value.find((g) => g.provider === id)
  return group?.cloud ? 'cloud' : group?.type ?? 'llamacpp'
}

const DEFAULT_TITLE = 'Nouvelle conversation'
// null = valeur du modèle (ou du serveur Ollama pour keep_alive) ; mêmes clés que ChatOptions (chat.service.ts)
const DEFAULT_OPTIONS = () => ({
  temperature: null, num_ctx: null, num_predict: null,
  top_p: null, top_k: null, min_p: null, repeat_penalty: null, seed: null, stop: null,
  keep_alive: null, format: null,
})

function newId() {
  return `${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 8)}`
}

function newConversation(model = null, provider = null) {
  // reprend les réglages de la conversation précédente : on enchaîne souvent plusieurs essais avec le même modèle
  const previous = conversation.value
  conversation.value = {
    id: newId(),
    title: DEFAULT_TITLE,
    model: model ?? previous?.model ?? null,
    provider: (model ? provider : previous?.provider) ?? OLLAMA,
    system: previous?.system ?? '',
    options: previous ? { ...DEFAULT_OPTIONS(), ...previous.options } : DEFAULT_OPTIONS(),
    think: previous?.think ?? true,
    messages: [],
    leaf: null, // id du dernier message du fil affiché
    created_at: new Date().toISOString(),
  }
  errorMessage.value = ''
}

async function loadConversations() {
  try {
    conversations.value = await $fetch('/api/chat/conversations')
  } catch {
    conversations.value = []
  }
}

// `message` (résultat d'une recherche) : fil affiché jusqu'à lui, même dans une autre variante, et amené à l'écran
const foundMessage = ref(null)
async function openConversation(id, message = null) {
  if (streaming.value) return
  errorMessage.value = ''
  try {
    const c = await $fetch(`/api/chat/conversations/${id}`)
    // conversations enregistrées avant l'ajout d'un réglage : les réglages manquants prennent « valeur du modèle »
    c.options = { ...DEFAULT_OPTIONS(), ...c.options }
    c.provider ??= OLLAMA // conversations d'avant le choix du fournisseur (18/12) : toutes avec Ollama
    if (message && !threadOf(c.messages, c.leaf).some((m) => m.id === message)) c.leaf = latestLeaf(c.messages, message)
    foundMessage.value = message
    conversation.value = c
  } catch (e) {
    errorMessage.value = e.data?.statusMessage ?? 'Impossible d\'ouvrir la conversation'
  }
}

async function deleteConversation(id) {
  await $fetch(`/api/chat/conversations/${id}`, { method: 'DELETE' })
  if (conversation.value?.id === id) newConversation()
  await loadConversations()
}

// Renomme une conversation, ouverte ou non. Pas encore enregistrée (aucune réponse) : titre changé localement,
// il partira avec le premier enregistrement.
async function renameConversation(id, title) {
  const clean = (title ?? '').trim().replace(/\s+/g, ' ').slice(0, 200)
  if (!clean) return
  if (conversation.value?.id === id) conversation.value.title = clean
  const summary = conversations.value.find((c) => c.id === id)
  if (!summary) return
  const previous = summary.title
  summary.title = clean
  try {
    await $fetch(`/api/chat/conversations/${id}`, { method: 'PATCH', body: { title: clean } })
  } catch (e) {
    summary.title = previous
    if (conversation.value?.id === id) conversation.value.title = previous
    errorMessage.value = e.data?.statusMessage ?? 'Renommage impossible'
  }
}

// Une écriture à la fois : deux écritures croisées du même fichier pourraient s'écraser
let writes = Promise.resolve()
function queueWrite(write) {
  writes = writes.then(write)
  return writes
}

function saveConversation() {
  return queueWrite(writeConversation)
}

async function writeConversation() {
  const c = conversation.value
  if (!c?.messages.length) return // conversation vide : rien à garder
  try {
    await $fetch(`/api/chat/conversations/${c.id}`, { method: 'PUT', body: c })
    await loadConversations()
  } catch (e) {
    errorMessage.value = e.data?.statusMessage ?? 'Conversation non enregistrée'
  }
}

// Stats d'une réponse, à partir du dernier morceau d'Ollama (durées en nanosecondes) et du TTFT mesuré ici
function buildStats(done, ttftSec, model) {
  const s = (ns) => (ns ? ns / 1e9 : null)
  const evalSec = s(done.eval_duration)
  return {
    model,
    tokens: done.eval_count ?? null,
    tokens_per_sec: done.eval_count && evalSec ? Math.round((done.eval_count / evalSec) * 10) / 10 : null,
    prompt_tokens: done.prompt_eval_count ?? null,
    // TTFT côté navigateur : envoi → premier morceau de texte ou de réflexion (chargement du modèle compris)
    ttft_sec: ttftSec,
    load_sec: s(done.load_duration),
    total_sec: s(done.total_duration),
    done_reason: done.done_reason ?? null, // « length » = coupé par la limite de tokens ou de contexte
  }
}

// Ajoute un message à la suite du fil affiché, qui se termine alors par lui
function appendMessage(c, message) {
  const id = newId()
  c.messages.push({ id, parent: c.leaf, ...message })
  c.leaf = id
}

// Range sur le serveur les images jointes (prepareImage() dans utils/chatImages.js) ; rend ce que garde le message.
// Lève une erreur si l'une est refusée : à appeler avant send(), pour ne pas perdre le message en cours de saisie.
async function uploadImages(images) {
  const { id } = conversation.value
  return Promise.all(images.map(async ({ data, width, height, label }) => {
    const saved = await $fetch(`/api/chat/conversations/${id}/images`, { method: 'POST', body: { data } })
    return { id: saved.id, width, height, ...(label ? { label } : {}) }
  }))
}

const imageUrl = (image) => `/api/chat/conversations/${conversation.value.id}/images/${image.id}`

// `think` : true/false pour un modèle à réflexion, null sinon (paramètre non envoyé à Ollama)
async function send(text, { think, images = [], files = [] }) {
  const c = conversation.value
  if (!c || streaming.value || !c.model) return
  if (text != null) {
    const content = text.trim()
    if (!content && !images.length && !files.length) return
    appendMessage(c, { role: 'user', content, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) })
    // titre automatique tiré du premier message, sauf si la conversation a déjà été renommée
    if (c.messages.length === 1 && c.title === DEFAULT_TITLE) c.title = content.replace(/\s+/g, ' ').slice(0, 60) || files[0]?.name.slice(0, 60) || 'Image'
  }
  await generate(think)
}

// Régénère une réponse du fil (la dernière si `id` est absent), avec le modèle et les réglages actuels : nouvelle
// variante, de même parent. L'ancienne et sa suite restent dans l'arbre. Seule une réponse en erreur, sans texte ni
// suite, est remplacée : elle n'a rien à comparer.
async function regenerate({ think, id = null }) {
  const c = conversation.value
  if (!c || streaming.value || !c.model) return
  const reply = id ? thread.value.find((m) => m.id === id) : thread.value.at(-1)
  if (reply?.role !== 'assistant') return
  c.leaf = reply.parent
  if (reply.error && !reply.content && !c.messages.some((m) => m.parent === reply.id)) {
    c.messages = c.messages.filter((m) => m.id !== reply.id)
  }
  await generate(think)
}

// Modifie un message envoyé et relance : nouvelle variante, de même parent. L'original et toute sa suite restent.
async function editMessage(id, text, { think }) {
  const c = conversation.value
  if (!c || streaming.value || !c.model) return
  const original = thread.value.find((m) => m.id === id)
  const content = text.trim()
  if (original?.role !== 'user' || !content || content === original.content) return
  c.leaf = original.parent
  appendMessage(c, { role: 'user', content, ...(original.images ? { images: original.images } : {}), ...(original.files ? { files: original.files } : {}) }) // mêmes pièces jointes
  await generate(think)
}

// Affiche une autre variante d'un message : le fil passe par elle, puis descend par les messages les plus récents.
// Seule la fin du fil est enregistrée, sans faire remonter la conversation dans la liste.
async function selectVariant(id) {
  const c = conversation.value
  if (!c || streaming.value) return
  const leaf = latestLeaf(c.messages, id)
  c.leaf = leaf
  await queueWrite(() => $fetch(`/api/chat/conversations/${c.id}`, { method: 'PATCH', body: { leaf } }).catch(() => {
    // pas enregistré : on rouvrira sur l'autre variante, rien n'est perdu
  }))
}

// « Continuer » : prolonge la dernière réponse, arrêtée ou coupée par la limite. Ollama reprend là où le texte
// s'arrête quand le dernier message envoyé vient du modèle. Réflexion coupée : elle a déjà eu lieu, et la
// réflexion n'est pas renvoyée dans l'historique (seul le texte de la réponse l'est).
async function continueReply({ think }) {
  if (!canContinue.value) return
  await generate(think === null ? null : false, { continuing: true })
}

// Supprime une variante et tout ce qui la suit, puis affiche sa voisine (la précédente, sinon la suivante).
// Jamais la dernière qui reste : ce serait couper le fil. Rend l'id de la variante affichée, null si rien n'est fait.
function deleteVariant(id) {
  const c = conversation.value
  if (!c || streaming.value) return null
  const variants = variantsOf(c.messages, id)
  const index = variants.findIndex((m) => m.id === id)
  const neighbor = variants[index - 1] ?? variants[index + 1]
  if (!neighbor) return null
  const kept = withoutBranch(c.messages, id)
  const keptIds = new Set(kept.map((m) => m.id))
  for (const m of c.messages) if (!keptIds.has(m.id)) rawExchanges.delete(m.id)
  c.messages = kept
  c.leaf = latestLeaf(kept, neighbor.id)
  saveConversation()
  return neighbor.id
}

/** Nombre de messages qui suivent `id`, dans toutes ses branches. */
function followersCount(id) {
  const { messages } = conversation.value
  return messages.length - withoutBranch(messages, id).length - 1
}

async function generate(think, { continuing = false } = {}) {
  const c = conversation.value
  // figés pour toute la réponse : changer de modèle pendant la génération ne concerne que la suivante
  const { model, provider } = c
  errorMessage.value = ''
  streaming.value = true
  // historique envoyé ; les réponses en erreur n'en font pas partie. En mode « Continuer », il se termine par
  // la réponse à prolonger (qui est aussi le message qui va recevoir la suite)
  const history = thread.value
    .filter((m) => !m.error)
    .map((m) => ({ role: m.role, content: messageText(m, canSeeImages.value), ...(m.images && canSeeImages.value ? { images: m.images } : {}) }))
  // conversation avec images, continuée avec un modèle qui ne les lit pas : le texte seul part, et on le dit
  const hiddenImages = !canSeeImages.value && thread.value.some((m) => m.images)
  const viaProvider = provider !== OLLAMA
  if (!continuing) {
    appendMessage(c, {
      role: 'assistant', content: '', thinking: '', model,
      ...(viaProvider ? { provider, provider_name: providerName(provider) } : {}),
      // ce qui a produit cette réponse : sans ça, deux variantes ne se comparent pas
      settings: replySettings({ options: c.options, think, system: c.system }, engineOf(provider)),
    })
  }
  const reply = thread.value.at(-1) // objet réactif : chaque morceau reçu met l'affichage à jour
  if (hiddenImages && !continuing) reply.notices = [`Images non envoyées : ${model} ne les lit pas`]
  if (reply.thinking === undefined) reply.thinking = ''
  const previousStats = continuing ? reply.stats : null
  delete reply.stats

  abortController = new AbortController()
  const startedAt = performance.now()
  let ttftSec = null
  let lastChunk = null
  let request = null
  let endpoint = null

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversation: c.id, model, provider, messages: history, system: c.system, options: c.options, think, continue: continuing }),
      signal: abortController.signal,
    })
    if (!response.ok || !response.body) {
      const detail = await response.json().catch(() => null)
      throw new Error(detail?.statusMessage || detail?.message || 'Échec de la requête de chat')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        const chunk = JSON.parse(line)
        // 1re ligne ajoutée par le serveur : le corps exact envoyé au moteur (vue « requête brute »)
        if (chunk.beavercode_request) {
          request = chunk.beavercode_request
          endpoint = chunk.beavercode_endpoint ?? null
          continue
        }
        // modèle de l'autre moteur déchargé de la carte graphique pour faire de la place
        if (chunk.beavercode_notice) {
          reply.notices = [...(reply.notices ?? []), chunk.beavercode_notice]
          continue
        }
        // erreur en cours de flux (ex. CUDA out of memory) : Ollama envoie {"error": "..."} après un statut 200
        if (chunk.error) throw new Error(chunk.error)
        const piece = chunk.message?.content ?? ''
        const thought = chunk.message?.thinking ?? ''
        if ((piece || thought) && ttftSec === null) ttftSec = (performance.now() - startedAt) / 1000
        reply.content += piece
        reply.thinking += thought
        if (chunk.done) lastChunk = chunk
      }
    }
    if (lastChunk) reply.stats = buildStats(lastChunk, ttftSec, model)
  } catch (e) {
    if (e.name === 'AbortError') {
      reply.stats = { model, ttft_sec: ttftSec, total_sec: (performance.now() - startedAt) / 1000, done_reason: 'stopped' }
    } else {
      reply.error = e.message ?? 'Erreur pendant la génération'
      if (previousStats) reply.stats = previousStats
    }
  } finally {
    // nombre de « Continuer » appliqués à cette réponse (les stats affichées sont celles du dernier morceau)
    if (continuing && reply.stats) reply.stats.continued = (previousStats?.continued ?? 0) + 1
    if (!reply.thinking) delete reply.thinking
    if (request) rawExchanges.set(reply.id, { request, endpoint, provider: providerName(provider), done: lastChunk })
    streaming.value = false
    abortController = null
    await saveConversation()
  }
}

function stop() {
  abortController?.abort()
}

// « Continuer » : la dernière réponse a du texte, et s'est arrêtée avant sa fin (bouton Arrêter ou limite atteinte)
const canContinue = computed(() => {
  const last = thread.value.at(-1)
  return !streaming.value && last?.role === 'assistant' && !!last.content && !last.error
    && ['length', 'stopped'].includes(last.stats?.done_reason)
})

function rawExchange(message) {
  return rawExchanges.get(message.id) ?? null
}

const canRegenerate = computed(() => {
  return !streaming.value && thread.value.at(-1)?.role === 'assistant'
})

export function useChat() {
  return {
    conversations,
    conversation,
    thread,
    providerGroups,
    providerName,
    loadProviderModels,
    streaming,
    errorMessage,
    canRegenerate,
    canContinue,
    rawExchange,
    newConversation,
    loadConversations,
    openConversation,
    deleteConversation,
    renameConversation,
    foundMessage,
    canSeeImages,
    uploadImages,
    imageUrl,
    send,
    regenerate,
    editMessage,
    selectVariant,
    deleteVariant,
    followersCount,
    continueReply,
    stop,
  }
}
