<template>
  <!-- Fournisseur compatible OpenAI (Strata, LM Studio, vLLM…) : lecture seule. Ni presets ni déchargement :
       l'API OpenAI ne les prévoit pas, les modèles sont servis tels que le serveur les a chargés -->
  <section>
    <p v-if="provider.cloud" class="mb-2 text-xs text-bc-text-secondary">
      Service en ligne, API sur <span class="font-mono">{{ config?.api_base ?? provider.url }}</span>. Les conversations et les
      tests du benchmark y partent ; les vitesses mesurées dépendent du réseau et de la charge du service.
    </p>
    <p v-else class="mb-2 text-xs text-bc-text-secondary">
      Serveur compatible OpenAI sur <span class="font-mono">{{ provider.url }}</span><template v-if="provider.container">,
      conteneur Docker <span class="font-mono">{{ provider.container }}</span></template>.
    </p>

    <p v-if="loading" class="text-sm text-bc-text-secondary">Lecture de la configuration…</p>
    <p v-else-if="error" class="text-sm text-bc-danger">{{ error }}</p>

    <!-- service en ligne : choix des modèles proposés et de leurs capacités (l'API OpenAI ne les donne pas) -->
    <CloudProviderModels v-else-if="config && provider.cloud" :provider="provider" :config="config" />

    <template v-else-if="config">
      <p v-if="!config.reachable" class="mb-3 text-sm text-bc-danger">Le serveur ne répond pas sur {{ provider.url }} (ou refuse la clé API) : modèles indisponibles.</p>

      <template v-else>
        <div class="mb-3 grid gap-2 sm:grid-cols-2 text-xs">
          <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
            <div class="text-bc-text-secondary">Version</div>
            <div class="font-mono text-sm text-bc-text-primary">{{ config.version ?? '?' }}</div>
            <div class="text-bc-text-secondary">{{ config.version ? 'lue dans /props' : 'le serveur ne la donne pas' }}</div>
          </div>
          <div class="rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2">
            <div class="text-bc-text-secondary">Modèles servis</div>
            <div class="font-mono text-sm text-bc-text-primary">{{ config.models.length }}</div>
            <div class="text-bc-text-secondary">liste de /v1/models</div>
          </div>
        </div>

        <div class="mb-3 overflow-x-auto rounded-bc border border-bc-border">
          <table class="w-full text-sm border-collapse">
            <thead>
              <tr class="text-left text-xs uppercase tracking-wide text-bc-text-secondary border-b border-bc-border">
                <th class="py-1.5 px-3 font-medium">Modèle</th>
                <th class="py-1.5 px-3 font-medium">État</th>
                <th class="py-1.5 px-3 font-medium">Capacités</th>
                <th class="py-1.5 px-3 font-medium">Contexte</th>
                <th class="py-1.5 px-3 font-medium">Réglages par défaut</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in config.models" :key="m.id" class="border-b border-bc-border last:border-b-0 align-top">
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-primary break-all">{{ m.id }}</td>
                <td class="py-1.5 px-3 text-xs whitespace-nowrap" :class="m.loaded ? 'text-bc-green' : 'text-bc-text-secondary'">
                  {{ m.loaded === null ? '?' : m.loaded ? 'chargé' : 'déchargé' }}
                </td>
                <td class="py-1.5 px-3 text-xs text-bc-text-secondary">{{ m.capabilities.map((c) => CAPABILITY_LABELS[c] ?? c).join(', ') }}</td>
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary whitespace-nowrap">{{ m.context ? m.context.toLocaleString('fr-FR') : '?' }}</td>
                <td class="py-1.5 px-3 font-mono text-xs text-bc-text-secondary">
                  <span v-for="p in m.parameters" :key="p.key" class="mr-3 inline-block"><span class="text-bc-text-primary">{{ p.key }}</span> = {{ p.value }}</span>
                  <span v-if="!m.parameters.length" class="font-sans">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="mb-3 text-xs text-bc-text-secondary">
          Capacités, contexte et réglages viennent de <span class="font-mono">/props</span> quand le serveur l'imite (comme llama-server) ;
          sinon seule la génération de texte est supposée. L'API OpenAI n'a pas de déchargement : seul Strata en a un à lui
          (fait automatiquement avant un modèle d'Ollama ou de llama.cpp, et rechargé à la requête suivante) ; les autres serveurs
          gardent leur modèle sur la carte graphique tant qu'ils tournent.
        </p>
      </template>

      <!-- Strata : ses réglages (strata.env) se modifient ici -->
      <StrataSettings v-if="isStrata" :provider-id="provider.id" />

      <div v-if="config.container" class="mb-3">
        <p class="mb-1 text-xs text-bc-text-secondary">
          Commande du conteneur <span class="font-mono">{{ config.container.name }}</span>
          <template v-if="config.container.compose_dir"> — docker-compose dans <span class="font-mono">{{ config.container.compose_dir }}</span></template>
        </p>
        <pre v-if="config.container.args" class="overflow-x-auto rounded-bc border border-bc-border bg-bc-surface-alt px-3 py-2 font-mono text-xs text-bc-text-primary whitespace-pre-wrap">{{ config.container.args.join(' ') }}</pre>
        <p v-else class="text-xs text-bc-warning">Conteneur introuvable (pas de Docker, ou pas de conteneur de ce nom).</p>
        <ul v-if="config.container.mounts.length" class="mt-2 space-y-0.5 text-xs">
          <li v-for="m in config.container.mounts" :key="m.destination" class="font-mono text-bc-text-secondary break-all">
            <span class="text-bc-text-primary">{{ m.source }}</span> → {{ m.destination }}
            <span class="font-sans">({{ m.readonly ? 'lecture seule' : 'lecture et écriture' }})</span>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import CloudProviderModels from './CloudProviderModels.vue'

const props = defineProps({
  provider: { type: Object, required: true }, // fournisseur ENREGISTRÉ de l'onglet : { id, name, type, url, container }
})
const provider = props.provider // ne change pas pendant la vie du composant (:key)

const CAPABILITY_LABELS = { completion: 'texte', tools: 'outils', thinking: 'réflexion', vision: 'vision' }

const config = ref(null)
const loading = ref(true)
const error = ref('')

// Strata (conteneur reconnu à son image) : réglages modifiables
const isStrata = ref(false)

onMounted(async () => {
  if (!provider.cloud) $fetch('/api/strata').then((list) => { isStrata.value = list.some((p) => p.id === provider.id) }).catch(() => {})
  try {
    config.value = (await $fetch(`/api/providers/${provider.id}/config`)).config
  } catch (e) {
    error.value = e?.data?.statusMessage ?? 'Impossible de lire la configuration.'
  } finally {
    loading.value = false
  }
})
</script>
