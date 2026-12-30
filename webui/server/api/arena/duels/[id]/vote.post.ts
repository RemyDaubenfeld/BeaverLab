import { voteDuel } from '../../../../services/arena.service';

// { vote: 'a' | 'b' | 'tie' | 'none' } → duel complet, avec le nom des modèles
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  return voteDuel(getRouterParam(event, 'id')!, body?.vote);
});
