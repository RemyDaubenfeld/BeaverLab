import { openLogStream, type LogEmitter } from '../services/logs.service';

// Flux SSE des logs d'une source : GET /api/logs?source=ollama|system|provider-<id> (défaut : ollama).
// Événements : `source` (docker / journalctl / file), puis une ligne par message (texte, ou { line, level }),
// `error` si la source est introuvable (la page ne se reconnecte pas).
export default defineEventHandler(async (event) => {
  const { source = 'ollama' } = getQuery(event);

  setResponseHeader(event, 'Content-Type', 'text/event-stream');
  setResponseHeader(event, 'Cache-Control', 'no-cache');
  setResponseHeader(event, 'Connection', 'keep-alive');
  event.node.res.flushHeaders?.();

  let emitter: LogEmitter;
  try {
    emitter = await openLogStream(String(source));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur inconnue';
    event.node.res.write(`event: error\ndata: ${JSON.stringify(message)}\n\n`);
    event.node.res.end();
    return;
  }

  event.node.res.write(`event: source\ndata: ${JSON.stringify(emitter.source)}\n\n`);

  emitter.onLine((line) => {
    event.node.res.write(`data: ${JSON.stringify(line)}\n\n`);
  });

  const heartbeat = setInterval(() => {
    event.node.res.write(`: heartbeat\n\n`);
  }, 15000);

  // fermeture de la page : res.on('close'), pas req.on('close') (voir CLAUDE.md)
  event.node.res.on('close', () => {
    clearInterval(heartbeat);
    emitter.stop();
  });

  return new Promise(() => {});
});
