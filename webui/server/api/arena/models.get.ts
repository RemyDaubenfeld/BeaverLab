import { arenaModels } from '../../services/arenaQuestion.service';

// Modèles qui peuvent répondre à une question : ceux du fournisseur global
export default defineEventHandler(() => arenaModels());
