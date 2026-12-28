import { listLogSources } from '../services/logs.service';

// Sources de la page Logs : [{ id, label, kind }] — Ollama, Système (Linux), chaque fournisseur ajouté avec conteneur
export default defineEventHandler(() => listLogSources());
