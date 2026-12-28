"""
openai_client.py

Client Python pour un serveur COMPATIBLE OPENAI quelconque (Strata, LM Studio, vLLM…), ajouté dans la WebUI
avec le type « Compatible OpenAI » (Paramétrage → Général). Utilisé par `benchmark_tool/benchmark.py` pour les
modèles nommés « <id du fournisseur>/<modèle> » ; adresse et clé API relues dans les réglages de la WebUI.

Sous-classe de LlamaCppClient : la requête (/v1/chat/completions en flux SSE), la lecture du flux (réflexion,
appels d'outils en morceaux, `timings`, `usage`) et le chunk final sont les mêmes. Ce qui change :

  - pas de routeur : le serveur sert ses modèles tels qu'il les a chargés — rien à charger (_ensure_loaded()
    vérifie seulement que le modèle existe), rien à décharger (l'API OpenAI n'en a pas). Exception : STRATA a ses
    propres adresses POST /unload et /load (reconnu à /health → "service": "strata") : décharger rend la carte
    graphique en ~1 s, et /load recharge en mesurant la durée (~10 s pour qwen4-35b-a3b-gsq-rco-iq2_s) ;
  - capacités, contexte et version viennent de /props quand le serveur imite llama-server (Strata le fait) ;
    sinon seule « completion » est supposée (et « vision » si /v1/models déclare des images en entrée) ;
  - sans `timings` (serveur qui ne les donne pas), les compteurs viennent de `usage` (voir LlamaCppClient.chat()).

Vérifié le 20/12/2026 sur Strata 0.1.84 (qwen4-35b-a3b-gsq-rco-iq2_s).

SERVICE EN LIGNE (`cloud=True`, 28/12 : OpenRouter, Groq, tunnel vers Kaggle…) : `base_url` est l'adresse de l'API,
version comprise (api_path = "") ; ni /props, ni /health, ni chargement, ni déchargement ; pas d'interrupteur de
réflexion (extension de llama-server) ; capacités = celles déclarées dans la WebUI (`models`), sinon texte seul ;
attente et nouvel essai sur HTTP 429 (quotas des offres gratuites).
"""

from __future__ import annotations

from typing import Any

import time

import httpx

from .llamacpp_client import LOAD_TIMEOUT_SEC, LlamaCppClient, LlamaCppError


class OpenAICompatClient(LlamaCppClient):
    """Client HTTP synchrone vers un serveur compatible OpenAI. S'utilise avec `with`, comme OllamaClient."""

    can_unload = False  # pas de presets (sert aux messages sur le contexte) ; le déchargement se demande à is_strata()

    def __init__(self, base_url: str, name: str, prefix: str, api_key: str | None = None, timeout: float = 120.0,
                 cloud: bool = False, models: list[dict[str, Any]] | None = None):
        super().__init__(base_url=base_url, timeout=timeout, api_key=api_key)
        self.engine_name = name   # nom du fournisseur dans la WebUI (ex. « StrataLLM »), enregistré avec les résultats
        self.prefix = prefix      # « <id>/ » : préfixe des noms de résultats
        self._strata: bool | None = None
        self.cloud = cloud
        # service en ligne : modèles choisis dans la WebUI → capacités déclarées (vide = tous, texte seul)
        self.declared = {m["id"]: list(m.get("capabilities") or []) for m in (models or []) if m.get("id")}
        if cloud:
            self.api_path = ""
            self.send_think_switch = False
            self.retry_rate_limit = True

    def is_strata(self) -> bool:
        """Serveur Strata (déchargement possible) ? Lu une fois dans /health."""
        if self.cloud:
            return False
        if self._strata is None:
            try:
                r = self._client.get("/health", timeout=5)
                self._strata = r.status_code < 400 and r.json().get("service") == "strata"
            except (httpx.HTTPError, ValueError):
                return False  # injoignable : on redemandera
        return self._strata

    def _control(self, path: str, timeout: float, **params) -> None:
        """POST de contrôle de Strata : corps JSON obligatoire (il refuse les formulaires d'autres sites)."""
        r = self._client.post(path, params=params, json={}, timeout=timeout)
        if r.status_code >= 400:
            raise LlamaCppError(f"{path} refusé par {self.engine_name} : HTTP {r.status_code} {r.text[:200]}")

    def _models(self) -> list[dict[str, Any]]:
        """/v1/models. Strata 0.1.89 n'y liste plus rien quand son modèle est déchargé (0.1.84 le gardait en
        « unloaded ») : on reprend alors celui de /health, marqué déchargé (_ensure_loaded le recharge par /load).
        Même règle que openaiModelEntries() dans la WebUI (providers.service.ts)."""
        data = super()._models()
        if data or not self.is_strata():
            return data
        try:
            h = self._client.get("/health", timeout=5).json()
        except (httpx.HTTPError, ValueError):
            return data
        if not h.get("model"):
            return data
        return [{"id": h["model"], "status": {"value": "loaded" if h.get("loaded") else "unloaded"},
                 "context_length": h.get("max_context")}]

    def _props(self) -> dict[str, Any]:
        """/props (sans modèle : il n'y a pas de routeur) ; {} si le serveur ne l'a pas. Strata 0.1.89 répond 503
        tant que son modèle est déchargé : on garde le dernier reçu (sinon outils et réflexion disparaîtraient)."""
        if self.cloud:
            return {}
        try:
            r = self._client.get("/props")
            r.raise_for_status()
            self._last_props = r.json()
        except (httpx.HTTPError, ValueError):
            pass
        return getattr(self, "_last_props", {})

    def _entry(self, model: str) -> dict[str, Any] | None:
        return next((m for m in self._models() if m["id"] == model), None)

    def _describes(self, props: dict[str, Any], model: str) -> bool:
        """/props ne décrit qu'un modèle : celui qu'il nomme (model_alias), ou le seul servi."""
        alias = props.get("model_alias")
        return alias == model if alias else len(self._models()) == 1

    def version(self) -> str | None:
        return None if self.cloud else super().version()

    def _ensure_loaded(self, model: str) -> None:
        if self.cloud and model in self.declared:
            return  # choisi dans la WebUI : pas besoin de relire toute la liste du service avant chaque modèle
        entry = self._entry(model)
        if entry is None:
            raise LlamaCppError(f"modèle « {model} » introuvable sur {self.engine_name}")
        # Strata déchargé : il se rechargerait à la requête, mais la durée finirait dans le TTFT du test ; /load
        # recharge d'abord en la mesurant (rendue par le chunk final de la requête suivante, comme llama.cpp)
        if (entry.get("status") or {}).get("value") == "unloaded" and self.is_strata():
            start = time.time()
            self._control("/load", LOAD_TIMEOUT_SEC)
            self._pending_load_ns = int((time.time() - start) * 1e9)

    def unload_all(self) -> list[str]:
        """Strata : décharge son modèle (attend jusqu'à 60 s la fin d'une requête en cours). Autres : rien (l'API
        OpenAI n'a pas de déchargement). Renvoie les modèles déchargés."""
        loaded = self.loaded_models()
        if not loaded or not self.is_strata():
            return []
        self._control("/unload", 70, wait=60)
        return loaded

    def loaded_models(self) -> list[str]:
        """Modèles que le serveur dit chargés (status de /v1/models, si le serveur le donne)."""
        if self.cloud:
            return []  # rien sur la carte graphique de cette machine
        try:
            return [m["id"] for m in self._models() if (m.get("status") or {}).get("value") == "loaded"]
        except (httpx.HTTPError, ValueError):
            return []

    def props(self, model: str) -> dict[str, Any]:
        props = self._props()
        return props if props and self._describes(props, model) else {}

    def list_models(self):
        if self.cloud and self.declared:
            from .ollama_client import ModelInfo
            return [ModelInfo(name=m, size=0) for m in self.declared]
        return super().list_models()

    def capabilities(self, model: str) -> list[str]:
        if self.cloud:
            # déclarées dans la WebUI (Paramétrage → onglet du service) ; jamais « thinking » (pas d'interrupteur commun)
            return ["completion", *self.declared.get(model, [])]
        p = self.props(model)
        caps = ["completion"]
        if p.get("chat_template_caps", {}).get("supports_tools"):
            caps.append("tools")
        if "enable_thinking" in (p.get("chat_template") or "") or p.get("chat_template_caps", {}).get("supports_reasoning_effort"):
            caps.append("thinking")
        entry = self._entry(model) or {}
        if "image" in ((entry.get("architecture") or {}).get("input_modalities") or []) or (p.get("modalities") or {}).get("vision"):
            caps.append("vision")
        return caps

    def context_length(self, model: str) -> int | None:
        if self.cloud and model in self.declared:
            return None  # inconnu sans relire /models (et sans effet : rien à régler ici)
        entry = self._entry(model) or {}
        return (entry.get("context_length") or entry.get("max_model_len") or (entry.get("meta") or {}).get("n_ctx")
                or (self.props(model).get("default_generation_settings") or {}).get("n_ctx"))

    def preset_args(self, model: str) -> dict[str, str]:
        """Conditions de mesure : le contexte seulement (pas de preset)."""
        ctx = self.context_length(model)
        return {"ctx-size": str(ctx)} if ctx else {}

    def model_file(self, model: str) -> str | None:
        return None  # fichier hors d'Ollama (pas de jumeau à chercher)
