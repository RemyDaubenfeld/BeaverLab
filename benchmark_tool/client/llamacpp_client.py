"""
llamacpp_client.py

Client Python pour llama-server (llama.cpp) en MODE ROUTEUR — un seul serveur, plusieurs modèles (« presets »
du fichier models.ini monté dans le conteneur par --models-preset), chargés à la demande. Utilisé par `benchmark_tool/benchmark.py` avec
`--backend llamacpp`, pour passer le même benchmark qu'avec Ollama et comparer les deux moteurs.

Même interface qu'OllamaClient (list_models(), capabilities(), version(), chat() → ChatChunk) : le benchmark
n'a pas à savoir à quel moteur il parle. Les différences d'API sont traduites ici :

  - llama-server parle le format OpenAI (/v1/chat/completions, flux SSE « data: {…} ») et non celui d'Ollama ;
  - la réflexion arrive dans `delta.reasoning_content` (→ ChatChunk.thinking) et se coupe par
    `chat_template_kwargs: {"enable_thinking": false}` (Qwen) au lieu du paramètre `think` d'Ollama ;
  - un appel d'outil arrive EN MORCEAUX (nom au premier morceau, arguments JSON découpés sur les suivants) :
    on les recolle et on renvoie l'appel complet, au format d'Ollama (arguments en dict) ;
  - les durées sont dans `timings` (millisecondes), sur les derniers morceaux du flux ;
  - le contexte (ctx-size) est fixé par le preset au chargement : `num_ctx` ne peut pas changer par requête ;
  - aucune durée de chargement n'est renvoyée : on la mesure nous-mêmes (voir _ensure_loaded()).

Formats vérifiés le 09/12/2026 sur llama-server b13043 (qwen4-35b-a3b-iq3xxs, qwen3-30b-a3b-instruct-2507).

DÉPENDANCE : httpx (comme ollama_client.py)
"""

from __future__ import annotations

import json
import time
from typing import Any, Iterator

import httpx

from .ollama_client import ChatChunk, ModelInfo, OllamaError

DEFAULT_BASE_URL = "http://localhost:11435"

# Réglages du preset qui changent la vitesse ou les réponses, relevés dans la ligne de commande du modèle
# (/v1/models → status.args) et enregistrés avec chaque test, comme la version d'Ollama côté Ollama.
RECORDED_ARGS = ("ctx-size", "n-cpu-moe", "n-gpu-layers", "cache-type-k", "cache-type-v", "flash-attn", "mmproj")

# Le chargement d'un gros MoE (27 Go, en partie lu depuis le disque) dépasse largement un appel HTTP ordinaire.
LOAD_TIMEOUT_SEC = 900.0

# Service en ligne gratuit : quota par minute (HTTP 429) ou serveurs saturés (503 ; 529 « overloaded » chez certains,
# vu le 28/12 chez Sandbase : « The server is overloaded »). On attend ce qu'il demande (Retry-After), sinon 10, 20, 40 s,
# au plus RATE_LIMIT_MAX_WAIT_SEC par attente ; au-delà de RATE_LIMIT_RETRIES essais, le test est en erreur (relançable).
RATE_LIMIT_RETRIES = 3
RATE_LIMIT_MAX_WAIT_SEC = 90.0
RETRY_STATUSES = (429, 503, 529)


def _retry_after(r: httpx.Response, attempt: int) -> float:
    try:
        wait = float(r.headers.get("retry-after", ""))
    except ValueError:
        wait = 10.0 * 2 ** attempt
    return min(max(wait, 1.0), RATE_LIMIT_MAX_WAIT_SEC)


class LlamaCppError(OllamaError):
    """Erreur renvoyée par llama-server. Sous-classe d'OllamaError : le benchmark les traite pareil."""


def _image_url(b64: str) -> str:
    """Image en base64 (encode_image_bytes()) → URL data: attendue par l'API OpenAI. Le type se devine aux
    premiers octets : PNG (« iVBOR »), JPEG (« /9j/ »), sinon WebP/autre."""
    mime = "image/png" if b64.startswith("iVBOR") else "image/jpeg" if b64.startswith("/9j/") else "image/webp"
    return f"data:{mime};base64,{b64}"


def _openai_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Conversation au format d'Ollama → format OpenAI, pour les tours d'outils (appels enchaînés du benchmark,
    run_tool_chain()) : dans un message assistant, chaque appel prend un `id` et `type: "function"`, ses arguments
    passent de dict en texte JSON ; un message `tool` garde son `tool_call_id` (le serveur relie la réponse à
    l'appel par lui) et perd `tool_name`, propre à Ollama. Les autres messages passent tels quels."""
    out = []
    for m in messages:
        if m.get("role") == "assistant" and m.get("tool_calls"):
            calls = []
            for i, call in enumerate(m["tool_calls"]):
                fn = call.get("function") or {}
                args = fn.get("arguments")
                calls.append({"id": call.get("id") or f"call_{i}", "type": "function",
                              "function": {"name": fn.get("name", ""),
                                           "arguments": args if isinstance(args, str) else json.dumps(args or {}, ensure_ascii=False)}})
            out.append({"role": "assistant", "content": m.get("content") or None, "tool_calls": calls})
        elif m.get("role") == "tool":
            out.append({"role": "tool", "tool_call_id": m.get("tool_call_id", ""), "content": m.get("content", "")})
        else:
            out.append(m)
    return out

def _parse_arguments(raw: str) -> Any:
    """Arguments d'un appel d'outil, recollés : dict si c'est du JSON valide (format d'Ollama), sinon le texte
    brut (un appel mal formé reste visible dans les résultats au lieu de disparaître)."""
    try:
        return json.loads(raw) if raw else {}
    except ValueError:
        return raw


class LlamaCppClient:
    """Client HTTP synchrone vers llama-server en mode routeur. S'utilise avec `with`, comme OllamaClient."""

    # nom du moteur et préfixe des résultats (« llama.cpp/<preset> ») ; OpenAICompatClient les remplace
    engine_name = "llama.cpp"
    prefix = "llama.cpp/"
    can_unload = True
    # chemin de l'API OpenAI sous base_url (un service en ligne a déjà la version dans son adresse : "")
    api_path = "/v1"
    # interrupteur de réflexion du chat template (extension de llama-server, refusée par un service en ligne)
    send_think_switch = True
    # attendre et réessayer sur HTTP 429 (quota d'un service en ligne gratuit)
    retry_rate_limit = False

    def __init__(self, base_url: str = DEFAULT_BASE_URL, timeout: float = 120.0, api_key: str | None = None):
        self.base_url = base_url.rstrip("/")
        # clé API (llama-server lancé avec --api-key) : envoyée sur toutes les requêtes, au format OpenAI
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self._client = httpx.Client(base_url=self.base_url, timeout=timeout, headers=headers)
        # durée du dernier chargement de modèle mesuré par _ensure_loaded(), rendue par le chunk final de la
        # requête suivante (load_duration_ns), comme Ollama le fait pour la requête qui a payé le chargement
        self._pending_load_ns: int | None = None

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "LlamaCppClient":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    # ─── Informations ────────────────────────────────────────────────────────

    def version(self) -> str | None:
        """Version de llama.cpp (build + commit, ex. « b13043-6606b17dd ») ; None si indisponible."""
        try:
            r = self._client.get("/props")
            r.raise_for_status()
            return r.json().get("build_info")
        except (httpx.HTTPError, ValueError):
            return None

    def _models(self) -> list[dict[str, Any]]:
        r = self._client.get(f"{self.api_path}/models")
        r.raise_for_status()
        return r.json().get("data", [])

    def list_models(self) -> list[ModelInfo]:
        """Presets du routeur (sections de models.ini)."""
        return [ModelInfo(name=m["id"], size=0) for m in self._models()]

    def preset_args(self, model: str) -> dict[str, str]:
        """Réglages du preset qui comptent pour la mesure (RECORDED_ARGS), lus dans sa ligne de commande."""
        entry = next((m for m in self._models() if m["id"] == model), None)
        args = (entry or {}).get("status", {}).get("args") or []
        recorded = {}
        for i, arg in enumerate(args):
            name = arg.removeprefix("--")
            if name in RECORDED_ARGS and i + 1 < len(args) and not args[i + 1].startswith("--"):
                recorded[name] = args[i + 1]
        return recorded

    def _ensure_loaded(self, model: str) -> None:
        """Charge le modèle s'il ne l'est pas, en mesurant la durée du chargement. /props?model=… le charge
        (le routeur décharge d'abord l'ancien, --models-max 1) et ne répond qu'une fois le modèle prêt :
        mesuré 23 s pour qwen3-30b-a3b-instruct-2507 (18 Go)."""
        entry = next((m for m in self._models() if m["id"] == model), None)
        if entry is None:
            raise LlamaCppError(f"preset « {model} » introuvable dans llama-server")
        if entry.get("status", {}).get("value") == "loaded":
            return
        start = time.time()
        r = self._client.get("/props", params={"model": model}, timeout=LOAD_TIMEOUT_SEC)
        if r.status_code >= 400:
            raise LlamaCppError(f"chargement de « {model} » impossible : {r.text[:300]}")
        self._pending_load_ns = int((time.time() - start) * 1e9)

    def unload_all(self) -> list[str]:
        """Décharge les modèles que llama-server garde en mémoire (avant un modèle d'Ollama, dans un run qui
        mélange les deux moteurs : la carte graphique n'a pas la place pour deux). Renvoie leurs noms."""
        unloaded = []
        for m in self._models():
            if m.get("status", {}).get("value") in ("loaded", "loading"):
                r = self._client.post("/models/unload", json={"model": m["id"]})
                if r.status_code < 400:
                    unloaded.append(m["id"])
        return unloaded

    def props(self, model: str) -> dict[str, Any]:
        """Propriétés du modèle (le charge si besoin) : modèle de prompt, capacités, contexte, fichier…"""
        self._ensure_loaded(model)
        r = self._client.get("/props", params={"model": model}, timeout=LOAD_TIMEOUT_SEC)
        r.raise_for_status()
        return r.json()

    def capabilities(self, model: str) -> list[str]:
        """Capacités au sens d'Ollama (completion, tools, thinking, vision), déduites de /props :
        - tools : le modèle de prompt (chat template) sait présenter des outils ;
        - thinking : le modèle de prompt a un interrupteur de réflexion — `enable_thinking` (Qwen3/Qwen4) ou
          un niveau d'effort. Qwen3-30B-A3B-Instruct-2507 (sans réflexion) n'a ni l'un ni l'autre ;
        - vision : un projecteur (mmproj) est chargé avec le preset."""
        p = self.props(model)
        caps = ["completion"]
        if p.get("chat_template_caps", {}).get("supports_tools"):
            caps.append("tools")
        if "enable_thinking" in (p.get("chat_template") or "") or p.get("chat_template_caps", {}).get("supports_reasoning_effort"):
            caps.append("thinking")
        if (p.get("modalities") or {}).get("vision"):
            caps.append("vision")
        return caps

    def context_length(self, model: str) -> int | None:
        """Contexte réellement alloué (ctx-size du preset)."""
        return (self.props(model).get("default_generation_settings") or {}).get("n_ctx")

    def model_file(self, model: str) -> str | None:
        """Chemin du GGUF dans le conteneur (ex. /ollama/sha256-…), pour retrouver le même modèle dans Ollama."""
        return self.props(model).get("model_path")

    # ─── Génération ──────────────────────────────────────────────────────────

    def chat(
        self,
        model: str,
        messages: list[dict[str, str]],
        tools: list[dict[str, Any]] | None = None,
        options: dict[str, Any] | None = None,
        images: list[str] | None = None,
        think: bool | None = None,
    ) -> Iterator[ChatChunk]:
        """Même contrat qu'OllamaClient.chat() : des ChatChunk au fil de la génération, puis un chunk final
        `done=True` avec les durées. `options` au format d'Ollama : temperature, seed, num_predict (→ max_tokens) ;
        num_ctx et num_gpu sont ignorés (fixés par le preset)."""
        self._ensure_loaded(model)

        if images and messages:
            last = messages[-1]
            parts = [{"type": "text", "text": last["content"]}]
            parts += [{"type": "image_url", "image_url": {"url": _image_url(b64)}} for b64 in images]
            messages = [*messages[:-1], {**last, "content": parts}]
        messages = _openai_messages(messages)

        options = options or {}
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "stream": True,
            # dernier morceau avec `usage` : nombre total de tokens du prompt (timings.prompt_n ne compte que
            # ceux qui n'étaient pas déjà dans le cache de prompt)
            "stream_options": {"include_usage": True},
        }
        for ours, theirs in (("temperature", "temperature"), ("seed", "seed"), ("num_predict", "max_tokens")):
            if options.get(ours) is not None:
                payload[theirs] = options[ours]
        if tools:
            payload["tools"] = tools
        if think is not None and self.send_think_switch:
            payload["chat_template_kwargs"] = {"enable_thinking": think}

        start = time.time()
        first_at: float | None = None  # premier morceau de texte : durée de génération quand `timings` manque
        finish_reason = None
        timings: dict[str, Any] = {}
        usage: dict[str, Any] = {}
        calls: dict[int, dict[str, str]] = {}  # appels d'outils en cours de recollage, par index

        for attempt in range(RATE_LIMIT_RETRIES + 1):
            with self._client.stream("POST", f"{self.api_path}/chat/completions", json=payload) as r:
                if r.status_code in RETRY_STATUSES and self.retry_rate_limit and attempt < RATE_LIMIT_RETRIES:
                    r.read()
                    time.sleep(_retry_after(r, attempt))
                    continue
                if r.status_code >= 400:
                    r.read()
                    raise LlamaCppError(f"HTTP {r.status_code} : {r.text[:300]}")
                for line in r.iter_lines():
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    data = json.loads(data_str)
                    if data.get("error"):
                        error = data["error"]
                        raise LlamaCppError(error.get("message", str(error)) if isinstance(error, dict) else str(error))
                    timings = data.get("timings") or timings
                    usage = data.get("usage") or usage
                    for choice in data.get("choices") or []:
                        finish_reason = choice.get("finish_reason") or finish_reason
                        delta = choice.get("delta") or {}
                        for call in delta.get("tool_calls") or []:
                            acc = calls.setdefault(call.get("index", 0), {"name": "", "arguments": ""})
                            fn = call.get("function") or {}
                            acc["name"] += fn.get("name") or ""
                            acc["arguments"] += fn.get("arguments") or ""
                        content = delta.get("content") or ""
                        # reasoning_content : llama-server, DeepSeek ; reasoning : OpenRouter
                        thinking = delta.get("reasoning_content") or delta.get("reasoning") or ""
                        # Le premier morceau (rôle seul, sans texte) n'est pas rendu : le benchmark mesure le TTFT
                        # au premier morceau reçu, il doit correspondre au premier token comme avec Ollama.
                        if content or thinking:
                            if first_at is None:
                                first_at = time.time()
                            yield ChatChunk(content=content, thinking=thinking)
            break

        load_ns, self._pending_load_ns = self._pending_load_ns, None
        ms = lambda key: int(timings[key] * 1e6) if timings.get(key) is not None else None  # noqa: E731
        yield ChatChunk(
            content="",
            done=True,
            total_duration_ns=int((time.time() - start) * 1e9) + (load_ns or 0),
            # sans `timings` (serveur OpenAI qui ne les donne pas) : tokens de `usage`
            eval_count=timings.get("predicted_n") or usage.get("completion_tokens"),
            # sans `timings` : depuis le premier morceau (comme la WebUI) — sinon les tok/s seraient calculés sur tout le
            # temps écoulé, attente du service et lecture du prompt comprises
            eval_duration_ns=ms("predicted_ms") or (int((time.time() - first_at) * 1e9) if first_at and usage.get("completion_tokens") else None),
            load_duration_ns=load_ns,
            prompt_eval_count=usage.get("prompt_tokens") or timings.get("prompt_n"),
            prompt_eval_duration_ns=ms("prompt_ms"),
            # « tool_calls » = fin normale après un appel d'outil ; « length » garde son sens (limite atteinte)
            done_reason="stop" if finish_reason == "tool_calls" else finish_reason,
            tool_calls=[
                {"function": {"name": c["name"], "arguments": _parse_arguments(c["arguments"])}}
                for _, c in sorted(calls.items())
            ],
        )
