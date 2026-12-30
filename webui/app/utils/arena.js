// Affichage de l'Arena, partagé par ses trois onglets

// nom sans le préfixe du fournisseur (« llama.cpp/gemma4-e4b » → « gemma4-e4b »), affiché à part en badge
export function arenaModelName({ model, provider }) {
  return provider === 'Ollama' ? model : model.replace(/^[^/]+\//, '')
}
