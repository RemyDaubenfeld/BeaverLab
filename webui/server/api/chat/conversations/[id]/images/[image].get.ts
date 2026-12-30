import { readChatImage } from '../../../../../services/chatImages.service';

// Image jointe, pour l'affichage dans le fil. Son identifiant est l'empreinte du contenu : elle ne change jamais
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'image') ?? '';
  const bytes = await readChatImage(getRouterParam(event, 'id') ?? '', id);
  setResponseHeader(event, 'Content-Type', id.endsWith('.png') ? 'image/png' : 'image/jpeg');
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  setResponseHeader(event, 'Cache-Control', 'private, max-age=31536000, immutable');
  return bytes;
});
