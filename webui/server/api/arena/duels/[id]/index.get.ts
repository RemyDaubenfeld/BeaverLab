import { getDuel } from '../../../../services/arena.service';

// Un duel voté, avec la question et les deux réponses
export default defineEventHandler((event) => getDuel(getRouterParam(event, 'id')!));
