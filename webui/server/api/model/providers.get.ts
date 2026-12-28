import { getSettings } from '../../services/settings.service';
import { providerModelList } from '../../services/providerModels.service';
import { localModels, type LocalModel } from '../../services/llamacppPresets.service';

// Modèles de TOUS les fournisseurs ajoutés, pour la liste unique de l'onglet Modèles (22/12) — Ollama vient de
// /api/model. Pour llama.cpp : ses presets, plus les GGUF du dossier /models avec ce qu'en dit leur en-tête
// (`local`) — y compris ceux dont le preset n'est pas encore connu de llama-server (`in_server: false`).
// → { global, groups: [{ provider, provider_name, type, folder?, models: [{ name, preset, ollama_model, capabilities, context, local, in_server }], error? }] }
export default defineEventHandler(async () => {
  const settings = getSettings();
  const groups = await Promise.all((settings.providers ?? []).map(async (provider) => {
    const group = { provider: provider.id, provider_name: provider.name, type: provider.type, folder: null as string | null, models: [] as any[], error: undefined as string | undefined };
    const [served, local] = await Promise.all([
      providerModelList(provider).catch(() => null),
      provider.type === 'llamacpp' && provider.container ? localModels(provider) : null,
    ]);
    if (!served) group.error = `${provider.name} ne répond pas`;
    const byPreset = new Map<string, LocalModel>((local?.models ?? []).filter((m) => m.preset).map((m) => [m.preset!, m]));
    group.models = (served ?? []).map((m) => {
      const l = byPreset.get(m.preset);
      byPreset.delete(m.preset);
      return { ...m, local: l ?? null, in_server: true };
    });
    // GGUF locaux que llama-server ne propose pas encore (preset pas encore créé, ou créé après son démarrage)
    for (const l of local?.models ?? []) {
      if (l.preset && !byPreset.has(l.preset)) continue;
      group.models.push({
        name: l.result_name ?? `llama.cpp/${l.file}`, preset: l.preset, ollama_model: null,
        capabilities: l.capabilities, context: null, parameters: [], local: l, in_server: false,
      });
    }
    if (local) {
      group.folder = local.folder;
      if (local.error) group.error = [group.error, local.error].filter(Boolean).join(' ; ');
    }
    return group;
  }));
  return { global: settings.global_provider ?? 'ollama', groups };
});
