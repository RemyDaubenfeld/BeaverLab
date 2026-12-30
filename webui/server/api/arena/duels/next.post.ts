import { nextDuel } from '../../../services/arena.service';

// Duel en attente, ou un nouveau, sans le nom des modèles ; { skip: id } = passer ce duel. duel: null = plus rien à opposer
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  return { duel: await nextDuel(body?.skip) };
});
