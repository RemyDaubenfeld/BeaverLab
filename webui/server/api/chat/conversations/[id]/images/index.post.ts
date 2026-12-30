import { saveChatImage } from '../../../../../services/chatImages.service';

// Range une image jointe : POST { data: <base64> } → { id }, à mettre dans `images` du message
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  return { id: await saveChatImage(getRouterParam(event, 'id') ?? '', body?.data) };
});
