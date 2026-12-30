import { buildOllamaPayload, chatStream, validateChatRequest } from '../../services/chat.service';
import { chatAdapterFor, freeProvidersGpu } from '../../services/chatProviders.service';
import { withoutImageData } from '../../services/chatImages.service';
import { refuseDuringTuning } from '../../services/presetTuning.service';
import { getProvider, getSettings } from '../../services/settings.service';

// Chat manuel : relaie la requête vers Ollama ou vers un fournisseur ajouté, et renvoie un flux NDJSON au
// format d'Ollama (un morceau JSON par ligne : message.content / message.thinking, puis un dernier morceau
// `done` avec les durées et compteurs de tokens). Flux d'Ollama : tel quel ; autre fournisseur : traduit par
// son adaptateur (chatProviders.service.ts). Le client lit le flux avec fetch().body.getReader().
// Lignes ajoutées par BeaverCode :
// - EN TÊTE : {"beavercode_request": <corps envoyé>, "beavercode_endpoint": "POST /api/chat"}, pour la vue
//   « requête brute » (ce que le moteur a reçu, sans le reconstruire ; seuls les octets des images sont omis) ;
// - {"beavercode_notice": "…"} : modèle de l'autre moteur déchargé de la carte graphique pour faire de la place.
export default defineEventHandler(async (event) => {
  const req = await validateChatRequest(await readBody(event));
  // service en ligne : rien sur la carte graphique, le réglage automatique d'un preset n'est pas gêné
  if (!getProvider(req.provider)?.cloud) refuseDuringTuning();

  // Bouton « Arrêter » : le navigateur coupe la connexion → on coupe la requête vers le moteur, qui arrête la
  // génération. Écoute de la RÉPONSE : la requête émet « close » dès la lecture de son corps (voir run.post.ts).
  const controller = new AbortController();
  event.node.res.on('close', () => controller.abort());

  const encoder = new TextEncoder();
  const notices: string[] = [];
  const notice = (text: string) => notices.push(text);
  let payload: Record<string, unknown>;
  let endpoint: string;
  let body: ReadableStream<Uint8Array>;

  if (req.provider === 'ollama') {
    await freeProvidersGpu(getSettings().providers ?? [], notice);
    payload = buildOllamaPayload(req);
    endpoint = 'POST /api/chat';
    let ollamaResponse: Response;
    try {
      ollamaResponse = await chatStream(payload, controller.signal);
    } catch {
      throw createError({ statusCode: 502, statusMessage: 'Ollama injoignable' });
    }
    if (!ollamaResponse.ok || !ollamaResponse.body) {
      // ex. 404 « model not found » : Ollama renvoie {"error": "..."}
      const detail = await ollamaResponse.json().catch(() => null);
      throw createError({ statusCode: ollamaResponse.status || 502, statusMessage: detail?.error ?? 'Échec de la requête de chat' });
    }
    body = ollamaResponse.body;
  } else {
    const provider = getProvider(req.provider);
    if (!provider) throw createError({ statusCode: 404, statusMessage: 'Fournisseur inconnu (supprimé ?) : choisis un autre modèle' });
    const adapter = chatAdapterFor(provider);
    if (!adapter) throw createError({ statusCode: 400, statusMessage: `Chat non pris en charge pour ${provider.name}` });
    payload = adapter.payload(req);
    endpoint = adapter.endpoint;
    body = await adapter.stream(provider, payload, controller.signal, notice);
  }

  setResponseHeader(event, 'Content-Type', 'application/x-ndjson');
  setResponseHeader(event, 'Cache-Control', 'no-cache');
  const head = [{ beavercode_request: withoutImageData(payload), beavercode_endpoint: endpoint }, ...notices.map((n) => ({ beavercode_notice: n }))]
    .map((line) => encoder.encode(JSON.stringify(line) + '\n'));
  const reader = body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) { for (const h of head) ctrl.enqueue(h); },
    async pull(ctrl) {
      const { done, value } = await reader.read();
      if (done) ctrl.close();
      else ctrl.enqueue(value);
    },
    cancel(reason) { return reader.cancel(reason); },
  });
  return sendStream(event, stream);
});
