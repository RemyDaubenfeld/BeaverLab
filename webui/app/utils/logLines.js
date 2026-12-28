// Lecture des lignes de logs (page Logs, components/logs/) : catégories et niveaux par format de source, et
// analyse d'une ligne reçue du serveur (GET /api/logs?source=…).

// --- Catégories et niveaux --------------------------------------------------------------------
// Les catégories dépendent du format des lignes de la source (`kind` de /api/log-sources).
// Ollama — trois formats (analysé sur 5000 lignes du conteneur Docker) :
// - Ollama lui-même : `time=… level=INFO source=… msg="…"`
// - les requêtes HTTP reçues (framework Gin) : `[GIN] 2026/11/16 - 16:21:19 | 200 | 18µs | 127.0.0.1 | GET "/api/ps"`
// - le moteur llama.cpp (llama-server) : `print_info: …`, `llama_model_loader: …`, `warning: …`
// llama.cpp (llama-server en mode routeur) — `<temps> <I|W|E|D> <module> …` ; les lignes d'un modèle chargé
// (processus enfant) sont préfixées de son port : `[53707] 0.01.909 I srv …`.
// Système (journalctl) — le serveur envoie { line, level } (niveau syslog) ; catégorie d'après l'émetteur.
export const CATEGORIES_BY_KIND = {
  ollama: [
    { id: 'ollama', label: 'Ollama', hint: 'Événements du serveur Ollama (chargement de modèle, mémoire, erreurs…)' },
    { id: 'engine', label: 'Moteur', hint: 'Sortie du moteur llama.cpp : chargement des tenseurs, KV cache, contexte…' },
    { id: 'http', label: 'HTTP', hint: 'Requêtes reçues par Ollama — en majorité le polling de cette WebUI (/api/ps, /api/tags toutes les 2 s), masquées par défaut', hidden: true },
  ],
  llamacpp: [
    { id: 'router', label: 'Routeur', hint: 'Le serveur principal : démarrage, chargement et déchargement des modèles' },
    { id: 'instance', label: 'Modèles', hint: 'Sortie de chaque modèle chargé (processus à part, lignes préfixées de son port [53707])' },
  ],
  system: [
    { id: 'kernel', label: 'Noyau', hint: 'Messages du noyau Linux (pilotes, GPU, USB…)' },
    { id: 'services', label: 'Services', hint: 'Services et programmes (Docker, réseau, session…)' },
  ],
  macos: [
    { id: 'kernel', label: 'Noyau', hint: 'Messages du noyau macOS (pilotes, mémoire…)' },
    { id: 'services', label: 'Services', hint: 'Services et programmes' },
  ],
  // Windows : Observateur d'événements, un journal par catégorie (le serveur envoie la catégorie)
  windows: [
    { id: 'system', label: 'Système', hint: 'Journal « Système » de Windows : pilotes, services, démarrage…' },
    { id: 'application', label: 'Applications', hint: 'Journal « Application » de Windows : programmes installés' },
  ],
}
export const OTHER_CATEGORIES = [{ id: 'all', label: 'Tout', hint: '' }]
export const LEVELS = [
  { id: 'error', label: 'Erreur', activeClass: 'border-bc-danger text-bc-danger bg-bc-danger-tint' },
  { id: 'warn', label: 'Avert.', activeClass: 'border-bc-warning text-bc-warning bg-bc-warning-tint' },
  { id: 'info', label: 'Info', activeClass: 'border-bc-border-strong text-bc-text-secondary bg-bc-surface-alt' },
  { id: 'debug', label: 'Debug', activeClass: 'border-bc-border-strong text-bc-text-secondary bg-bc-surface-alt' },
]

// Une ligne reçue (texte, ou { line, level } pour le journal du système) → { id, raw, category, level }
let nextLineId = 0
const KEYWORD_ERROR = /\b(error|fail(ed|ure)?|fatal|panic|abort(ed)?)\b/i
const KEYWORD_WARN = /\bwarn(ing)?\b/i

export function parseLine(data, kind) {
  if (typeof data === 'object' && data) {
    // Windows : catégorie donnée par le serveur ; Linux : d'après l'émetteur
    const category = data.category ?? (/^\S+ \S+ kernel:/.test(data.line) ? 'kernel' : 'services')
    return { id: nextLineId++, raw: data.line, level: data.level, category }
  }
  const raw = data
  if (kind === 'llamacpp') {
    const line = { id: nextLineId++, raw, category: /^\[\d+\] /.test(raw) ? 'instance' : 'router', level: 'info' }
    const letter = /^(?:\[\d+\] )?[\d.]+ ([IWEDT]) /.exec(raw)
    if (letter) line.level = { I: 'info', W: 'warn', E: 'error', D: 'debug', T: 'debug' }[letter[1]]
    else if (/^(?:\[\d+\] )?error:/.test(raw) || KEYWORD_ERROR.test(raw)) line.level = 'error'
    else if (/^(?:\[\d+\] )?warn:/.test(raw) || KEYWORD_WARN.test(raw)) line.level = 'warn'
    return line
  }
  if (kind !== 'ollama') {
    // format inconnu : une seule catégorie, niveau d'après les mots-clés
    return { id: nextLineId++, raw, category: 'all', level: KEYWORD_ERROR.test(raw) ? 'error' : KEYWORD_WARN.test(raw) ? 'warn' : 'info' }
  }

  const line = { id: nextLineId++, raw, category: 'engine', level: 'info' }

  const levelMatch = /\blevel=(ERROR|WARN|INFO|DEBUG|TRACE)\b/.exec(raw)
  if (levelMatch) {
    line.category = 'ollama'
    line.level = { ERROR: 'error', WARN: 'warn', INFO: 'info', DEBUG: 'debug', TRACE: 'debug' }[levelMatch[1]]
    return line
  }

  // [GIN] … | 200 | … : niveau d'après le code HTTP (5xx erreur serveur, 4xx requête refusée)
  const gin = /^\[GIN\][^|]*\|\s*(\d{3})\s*\|/.exec(raw)
  if (gin) {
    line.category = 'http'
    const code = Number(gin[1])
    line.level = code >= 500 ? 'error' : code >= 400 ? 'warn' : 'info'
    return line
  }

  // moteur : pas de niveau explicite, on se fie aux mots-clés (ex. « warning: no usable GPU found »)
  if (KEYWORD_ERROR.test(raw)) line.level = 'error'
  else if (KEYWORD_WARN.test(raw)) line.level = 'warn'
  return line
}
