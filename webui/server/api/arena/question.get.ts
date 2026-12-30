import { questionState } from '../../services/arenaQuestion.service';

// Génération en cours (étape 1 ou 2), dernier échec, duel qui attend un vote (sans les noms)
export default defineEventHandler(() => questionState());
