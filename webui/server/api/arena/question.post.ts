import { askDuel } from '../../services/arenaQuestion.service';

// { question, models: [nom | null, nom | null], think } → lance les deux réponses
export default defineEventHandler(async (event) => {
  await askDuel(await readBody(event));
  return { ok: true };
});
