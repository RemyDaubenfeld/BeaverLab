import { deleteDuel } from '../../../../services/arena.service';

// Annule un vote : le duel pourra être tiré de nouveau
export default defineEventHandler(async (event) => {
  await deleteDuel(getRouterParam(event, 'id')!);
  return { ok: true };
});
