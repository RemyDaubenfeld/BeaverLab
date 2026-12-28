// Nom de modèle accepté par les routes (chat, benchmark, réglages) — une seule règle, lue par la page et le serveur.
// Ollama : « qwen3:8b », « hf.co/user/repo:Q4_K_M » ; fournisseurs ajoutés : « <id>/<modèle> » ; services en ligne :
// « ~z-ai/glm-latest:free » (OpenRouter préfixe ses alias d'un « ~ »), « org/modèle@version », « …+… ».
// Ni espace ni caractère de shell : le nom part en argument de benchmark.py (spawn sans shell) et dans des URL.
export const MODEL_NAME_RE = /^[\w.:/@+~-]{1,200}$/;
