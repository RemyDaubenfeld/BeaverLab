import { arenaSummary } from '../../services/arena.service';

// Classement, accord avec le juge, nombre de duels encore possibles et duels votés
export default defineEventHandler(() => arenaSummary());
