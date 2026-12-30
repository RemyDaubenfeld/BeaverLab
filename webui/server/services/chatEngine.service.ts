import { buildOllamaPayload, chatStream, type ChatRequest } from './chat.service';
import { chatAdapterFor, freeProvidersGpu } from './chatProviders.service';
import { getProvider, getSettings } from './settings.service';

export interface OpenedChat {
  payload: Record<string, unknown> // corps exact envoyé au moteur
  endpoint: string
  body: ReadableStream<Uint8Array> // NDJSON au format d'Ollama, quel que soit le moteur
  notices: string[] // modèles déchargés de la carte graphique pour faire de la place
}

/** Envoie une requête de chat au moteur de son fournisseur (page WebUI et Arena), après avoir libéré la carte graphique. */
export async function openChat(req: ChatRequest, signal: AbortSignal): Promise<OpenedChat> {
  const notices: string[] = [];
  const notice = (text: string) => notices.push(text);

  if (req.provider === 'ollama') {
    await freeProvidersGpu(getSettings().providers ?? [], notice);
    const payload = buildOllamaPayload(req);
    let response: Response;
    try {
      response = await chatStream(payload, signal);
    } catch {
      throw createError({ statusCode: 502, statusMessage: 'Ollama injoignable' });
    }
    if (!response.ok || !response.body) {
      // ex. 404 « model not found » : Ollama renvoie {"error": "..."}
      const detail = await response.json().catch(() => null);
      throw createError({ statusCode: response.status || 502, statusMessage: detail?.error ?? 'Échec de la requête de chat' });
    }
    return { payload, endpoint: 'POST /api/chat', body: response.body, notices };
  }

  const provider = getProvider(req.provider);
  if (!provider) throw createError({ statusCode: 404, statusMessage: 'Fournisseur inconnu (supprimé ?) : choisis un autre modèle' });
  const adapter = chatAdapterFor(provider);
  if (!adapter) throw createError({ statusCode: 400, statusMessage: `Chat non pris en charge pour ${provider.name}` });
  const payload = adapter.payload(req);
  const body = await adapter.stream(provider, payload, signal, notice);
  return { payload, endpoint: adapter.endpoint, body, notices };
}
