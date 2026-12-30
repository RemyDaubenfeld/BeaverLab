import { dropQuestion } from '../../services/arenaQuestion.service';

// Arrête la génération, ou abandonne le duel qui attend un vote
export default defineEventHandler(async () => {
  await dropQuestion();
  return { ok: true };
});
