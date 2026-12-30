import type { ChatRequest } from './chat.service';
import { openaiApiBase, type ProviderSetting } from './settings.service';
import { CLOUD_OPTION_KEYS } from '#shared/chatOptions';
import { authHeaders, listProviderLoaded, unloadProviderModel } from './providers.service';
import { imageDataUrl } from './chatImages.service';
import { getLoadedModels, unloadModel } from './ollama.service';

// --- Chat vers un fournisseur ajouté (page WebUI) -----------------------------------------------
//
// Le navigateur ne connaît qu'un format de flux : celui d'Ollama (NDJSON, `message.content` /
// `message.thinking`, puis un dernier morceau `done` avec durées et compteurs). Chaque type de fournisseur
// a donc un adaptateur qui construit SA requête et TRADUIT sa réponse dans ce format : useChat.js,
// la jauge de contexte, les stats et « Continuer » marchent sans savoir d'où vient la réponse.
//
// Une carte graphique de 4 Go ne tient pas deux modèles : avant de répondre, l'adaptateur libère ce que
// l'autre moteur garde sur le GPU (comme le benchmark), et le signale par une ligne `beavercode_notice`.

export interface ChatAdapter {
  /** Corps exact envoyé au fournisseur (renvoyé aussi au navigateur, vue « requête brute »). */
  payload(req: ChatRequest): Record<string, unknown>
  /** Adresse de la requête, affichée dans la vue « requête brute ». */
  endpoint: string
  /**
   * Envoie la requête et renvoie le flux traduit au format NDJSON d'Ollama. Erreur HTTP avant le flux :
   * exception avec statusCode/statusMessage (relayée telle quelle au navigateur).
   */
  stream(provider: ProviderSetting, payload: Record<string, unknown>, signal: AbortSignal,
    notice: (text: string) => void): Promise<ReadableStream<Uint8Array>>
}

// --- llama.cpp (llama-server, API OpenAI) ---

// Réglages du chat → noms de llama-server (top_k, min_p, repeat_penalty : extensions de llama-server à
// l'API OpenAI). num_ctx et keep_alive n'ont pas d'équivalent par requête : le contexte est celui du preset
// (ctx-size, fixé au chargement), et un modèle reste chargé jusqu'à ce qu'on le décharge.
const LLAMACPP_OPTION_KEYS: Record<string, string> = {
  temperature: 'temperature', top_p: 'top_p', top_k: 'top_k', min_p: 'min_p',
  repeat_penalty: 'repeat_penalty', seed: 'seed', stop: 'stop', num_predict: 'max_tokens',
};

function llamacppPayload(req: ChatRequest): Record<string, unknown> {
  // images : morceaux du contenu dans l'API OpenAI, champ `images` à part chez Ollama
  const thread = req.messages.map(({ images, ...m }) => (images?.length
    ? { ...m, content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...images.map((i) => ({ type: 'image_url', image_url: { url: imageDataUrl(i) } }))] }
    : m));
  const messages = req.system ? [{ role: 'system', content: req.system }, ...thread] : thread;
  const payload: Record<string, unknown> = { model: req.model, messages, stream: true };
  for (const [key, name] of Object.entries(LLAMACPP_OPTION_KEYS)) {
    const value = req.options[key as keyof ChatRequest['options']];
    if (value !== null) payload[name] = value;
  }
  // réflexion : interrupteur du chat template (Qwen3, gemma4…), comme dans le client Python du benchmark
  if (req.think !== null) payload.chat_template_kwargs = { enable_thinking: req.think };
  const format = req.options.format;
  if (format === 'json') payload.response_format = { type: 'json_object' };
  else if (format) payload.response_format = { type: 'json_schema', json_schema: { schema: format } };
  // « Continuer » : rien à ajouter. llama-server prolonge un dernier message du modèle au lieu d'en
  // commencer un nouveau (vérifié : « Bonjour, je suis » → « Qwen, votre assistant virtuel. »).
  return payload;
}

/** État d'un preset dans le routeur : 'loaded', 'loading', 'unloaded'… ; null si injoignable. */
async function presetStatus(provider: ProviderSetting, preset: string): Promise<string | null> {
  try {
    const { data } = await $fetch<{ data: Array<{ id: string, status?: { value?: string } }> }>(
      `${openaiApiBase(provider)}/models`, { timeout: 5000, headers: authHeaders(provider.api_key) });
    return data.find((m) => m.id === preset)?.status?.value ?? null;
  } catch {
    return null;
  }
}

/** Décharge d'Ollama les modèles présents sur le GPU (pas ceux sur CPU, comme le juge du benchmark). */
async function freeOllamaGpu(notice: (text: string) => void): Promise<void> {
  let loaded;
  try {
    loaded = await getLoadedModels();
  } catch {
    return; // Ollama injoignable : rien à libérer de ce côté
  }
  for (const m of loaded.filter((x) => x.size_vram > 0)) {
    try {
      await unloadModel(m.name);
      notice(`Ollama : ${m.name} déchargé de la carte graphique`);
    } catch {
      // déchargement refusé : llama-server tentera quand même de charger le sien
    }
  }
}

const ns = (ms: number | undefined) => (typeof ms === 'number' ? Math.round(ms * 1e6) : undefined);

const llamacppAdapter: ChatAdapter = {
  endpoint: 'POST /v1/chat/completions',
  payload: llamacppPayload,

  async stream(provider, payload, signal, notice) {
    const preset = payload.model as string;
    // service en ligne : rien à charger ici, la carte graphique d'Ollama n'est pas concernée
    const status = provider.cloud ? 'cloud' : await presetStatus(provider, preset);
    if (status !== 'loaded' && status !== 'cloud') await freeOllamaGpu(notice);

    const startedAt = performance.now();
    const response = await fetch(`${openaiApiBase(provider)}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(provider.api_key) },
      body: JSON.stringify(payload),
      signal,
    }).catch(() => {
      throw createError({ statusCode: 502, statusMessage: `${provider.name} injoignable` });
    });
    if (!response.ok || !response.body) {
      // llama-server : {"error": {"code", "message", "type"}} (ex. preset inconnu, prompt plus long que ctx-size)
      const detail = await response.json().catch(() => null);
      let message = detail?.error?.message ?? (typeof detail?.error === 'string' ? detail.error : null);
      // OpenRouter : « Provider returned error » seul ne dit rien ; le vrai motif est dans metadata (hébergeur du modèle
      // et sa réponse brute — ex. « temporarily rate-limited upstream » : saturé chez l'hébergeur, pas notre quota)
      const meta = detail?.error?.metadata;
      if (meta?.raw || meta?.provider_name) {
        const raw = typeof meta.raw === 'string' ? meta.raw : meta.raw ? JSON.stringify(meta.raw) : '';
        message = `${message ?? 'Erreur'} (${[meta.provider_name, raw.slice(0, 300)].filter(Boolean).join(' : ')})`;
      }
      // offres gratuites : quota par minute ou par jour (OpenRouter, Groq…) — le dire, plutôt qu'un message vague
      // 429 = quota du compte OU modèle saturé chez son hébergeur (OpenRouter : « rate-limited upstream », fréquent sur
      // les modèles :free populaires) — le second ne dépend pas de nous, autant le dire
      if (response.status === 429) {
        const upstream = /upstream/i.test(message ?? '');
        message = `${provider.name} : ${upstream ? 'modèle saturé chez son hébergeur, ce n\'est pas ton quota' : 'trop de requêtes (quota du compte ou du modèle)'} (HTTP 429)${message ? ` — ${message}` : ''}. Réessayer plus tard${upstream ? ' ou choisir un autre modèle gratuit' : ''}.`;
      }
      throw createError({ statusCode: response.status || 502, statusMessage: message ?? `Échec de la requête vers ${provider.name}` });
    }

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    const line = (obj: unknown) => encoder.encode(JSON.stringify(obj) + '\n');
    let buffer = '';
    let firstChunkAt: number | null = null;
    let finishReason: string | null = null;
    let timings: Record<string, number> | null = null;
    let usage: { prompt_tokens?: number, completion_tokens?: number } | null = null; // serveur OpenAI sans `timings`
    let finished = false;

    // Morceau final au format d'Ollama : durées en nanosecondes. Le chargement n'est pas mesuré par
    // llama-server : estimé quand le preset n'était pas chargé (attente du 1er morceau − lecture du prompt).
    const doneChunk = () => {
      const now = performance.now();
      const load = status !== 'loaded' && status !== 'cloud' && firstChunkAt !== null && timings
        ? Math.max(0, firstChunkAt - startedAt - (timings.prompt_ms ?? 0)) : undefined;
      return {
        model: preset,
        message: { role: 'assistant', content: '' },
        done: true,
        // « length » = coupé par max_tokens ou par le contexte du preset (même sens que chez Ollama)
        done_reason: finishReason === 'length' ? 'length' : 'stop',
        total_duration: ns(now - startedAt),
        load_duration: ns(load),
        // prompt complet, cache compris : c'est ce que lit la jauge de contexte (prompt_n seul = tokens relus)
        prompt_eval_count: timings ? (timings.prompt_n ?? 0) + (timings.cache_n ?? 0) : usage?.prompt_tokens,
        prompt_eval_duration: ns(timings?.prompt_ms),
        // sans `timings` (serveur OpenAI qui ne les donne pas) : tokens de `usage`, durée mesurée ici depuis le 1er morceau
        eval_count: timings?.predicted_n ?? usage?.completion_tokens,
        eval_duration: ns(timings?.predicted_ms ?? (usage && firstChunkAt !== null ? now - firstChunkAt : undefined)),
        timings, // tel que renvoyé par llama-server (vue « requête brute »)
      };
    };

    // une ligne SSE → zéro ou une ligne NDJSON
    const translate = (raw: string): Uint8Array | null => {
      if (!raw.startsWith('data:')) return null; // lignes vides, commentaires SSE
      const data = raw.slice(5).trim();
      if (data === '[DONE]') {
        finished = true;
        return line(doneChunk());
      }
      let chunk: any;
      try {
        chunk = JSON.parse(data);
      } catch {
        return null;
      }
      if (chunk.error) return line({ error: chunk.error.message ?? String(chunk.error) });
      if (chunk.timings) timings = chunk.timings;
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const content = choice?.delta?.content ?? '';
      // reasoning_content : llama-server, DeepSeek ; reasoning : OpenRouter
      const thinking = choice?.delta?.reasoning_content ?? choice?.delta?.reasoning ?? '';
      if (!content && !thinking) return null;
      firstChunkAt ??= performance.now();
      return line({ model: preset, message: { role: 'assistant', content, thinking }, done: false });
    };

    return new ReadableStream<Uint8Array>({
      async pull(ctrl) {
        // lit jusqu'à avoir au moins une ligne traduite à envoyer (beaucoup de lignes SSE n'en donnent pas)
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            if (buffer.trim()) {
              const out = translate(buffer.trim());
              if (out) ctrl.enqueue(out);
            }
            if (!finished) ctrl.enqueue(line(doneChunk())); // flux fermé sans [DONE]
            ctrl.close();
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? ''; // dernière ligne peut-être incomplète : gardée pour le morceau suivant
          let sent = false;
          for (const l of lines) {
            const out = translate(l.trim());
            if (out) {
              ctrl.enqueue(out);
              sent = true;
            }
          }
          if (sent) return;
        }
      },
      cancel(reason) { return reader.cancel(reason); },
    });
  },
};

// --- Compatible OpenAI (Strata, LM Studio, vLLM…) ---
// Même requête et même traduction que llama.cpp (Strata imite llama-server : timings, reasoning_content,
// chat_template_kwargs, top_k/min_p/repeat_penalty — vérifié le 20/12 sur Strata 0.1.84), plus `usage` en fin de
// flux pour les serveurs qui ne donnent pas `timings`. Si /v1/models ne dit pas que le modèle est chargé (Strata
// déchargé : il se recharge à la requête), on libère le GPU d'Ollama avant ; le chargement est estimé comme pour
// llama.cpp.
const openaiAdapter: ChatAdapter = {
  ...llamacppAdapter,
  payload: (req) => ({ ...llamacppPayload(req), stream_options: { include_usage: true } }),
};

// --- Service en ligne (compatible OpenAI marqué « cloud », 28/12) ---
// Même flux et même traduction, mais une requête au format OpenAI STANDARD : les extensions de llama-server (top_k,
// min_p, repeat_penalty, chat_template_kwargs) peuvent valoir un refus (HTTP 400) — elles ne sont pas envoyées.
// Réflexion : pas d'interrupteur standard, le modèle fait comme il l'entend (sa réflexion s'affiche si le service la
// renvoie dans reasoning_content ou reasoning).
const cloudAdapter: ChatAdapter = {
  ...llamacppAdapter,
  payload(req) {
    const options = Object.fromEntries(Object.entries(req.options).map(([k, v]) => [k, CLOUD_OPTION_KEYS.includes(k) ? v : null]));
    const payload = llamacppPayload({ ...req, think: null, options: options as ChatRequest['options'] });
    return { ...payload, stream_options: { include_usage: true } };
  },
};

export const CHAT_ADAPTERS: Record<string, ChatAdapter> = { llamacpp: llamacppAdapter, openai: openaiAdapter };

/** Adaptateur du chat pour ce fournisseur (undefined : type sans chat). */
export function chatAdapterFor(provider: ProviderSetting): ChatAdapter | undefined {
  return provider.cloud ? cloudAdapter : CHAT_ADAPTERS[provider.type];
}

// --- Ollama : libérer le GPU des fournisseurs ajoutés avant de répondre ---

/** Avant une requête à Ollama : décharge ce que les fournisseurs ajoutés gardent sur le GPU. */
export async function freeProvidersGpu(providers: ProviderSetting[], notice: (text: string) => void): Promise<void> {
  for (const p of providers) {
    let loaded;
    try {
      loaded = await listProviderLoaded(p);
    } catch {
      continue; // serveur arrêté : il n'occupe pas le GPU
    }
    for (const m of loaded) {
      if (m.unloadable === false) {
        // compatible OpenAI sans déchargement (tout sauf Strata) : Ollama aura moins de place sur la carte graphique
        notice(`${p.name} : ${m.name} reste sur la carte graphique (ce serveur ne sait pas décharger un modèle)`);
        continue;
      }
      try {
        await unloadProviderModel(p, m.name);
        notice(`${p.name} : ${m.name} déchargé de la carte graphique`);
      } catch {
        // échec : Ollama chargera quand même son modèle, partiellement sur CPU s'il manque de place
      }
    }
  }
}
