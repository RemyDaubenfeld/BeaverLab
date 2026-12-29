import { renameConversation, setConversationLeaf } from '../../../services/chat.service';

// Modifie une conversation enregistrée sans la faire remonter dans la liste :
// { title } = renommage, { leaf } = variante affichée (id du dernier message du fil)
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? '';
  const body = await readBody<{ title?: unknown; leaf?: unknown }>(event);
  if (body?.leaf !== undefined) return { leaf: await setConversationLeaf(id, body.leaf) };
  return { title: await renameConversation(id, body?.title) };
});
