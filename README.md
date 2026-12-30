<p align="center">
  <img src=".github/assets/BeaverProject_logo.webp" alt="BeaverProject" width="420">
</p>

# BeaverProject

![status](https://img.shields.io/badge/status-work--in--progress-yellow)

BeaverProject is a local-first AI toolkit for a modest machine (developed on a laptop with a 4 GB GPU and 32 GB of RAM). It brings together two separate but complementary projects:

| | Project | What it is |
|---|---|---|
| <img src=".github/assets/BeaverLab_logo.webp" alt="BeaverLab" width="140"> | **BeaverLab**, the WebUI | Try models, compare them, tune the engines. **This repository, usable today.** |
| <img src=".github/assets/BeaverCode_logo.webp" alt="BeaverCode" width="140"> | **[BeaverCode](https://github.com/RemyDaubenfeld/BeaverCode)**, the harness | The coding agent, forked from [OpenFox](https://github.com/co-l/openfox). Separate repository, not usable yet. |

> The UI and the project notes are in French (English coming soon).

## Why these names

**BeaverCode, the harness.** The beaver, a tireless builder working away in its corner. BeaverCode is the coding agent: it builds code, locally, on your machine.

**BeaverLab, the WebUI.** The same beaver, in its lab. BeaverLab is where you try models, compare them and tune the engines.

In one sentence: **BeaverLab prepares and tests, BeaverCode builds.**

The two stand on their own. BeaverCode only needs a provider (Ollama, llama.cpp, any OpenAI-compatible server); BeaverLab is an optional companion that helps you pick and tune the model it runs on.

## BeaverLab

BeaverLab is one Nuxt WebUI that lets you:

- manage local models in Ollama;
- chat with them;
- benchmark them;
- compare them with the same models running in other engines (llama.cpp, any OpenAI-compatible server, free online APIs).

## BeaverLab features

### Models

- **One list for every provider.** It shows Ollama models, llama.cpp presets and models from OpenAI-compatible servers. Each row shows that model's own benchmark score. You can filter by provider and by capability (vision, tools, thinking, embedding…).
- **Download.** Browse the Ollama library and Hugging Face, then pull with live progress. Quantizations that Ollama cannot pull from Hugging Face are flagged with the reason (split GGUFs, non-llama.cpp names, side files such as `mmproj`).
- **Import a local GGUF file.** The WebUI hashes it, uploads it as a blob and creates the model.
- **Model details.** Edit parameters and the system prompt, copy, rename, load parameter presets (`~/.ollama/modelfiles/`). The VRAM estimate takes the KV cache type into account.
- **Loaded models.** See what is loaded in Ollama and in each added provider, and unload it.

### Chat

- Conversations are saved to `webui/.data/conversations/`.
- Regenerated replies and edited messages are kept as variants you can switch between.
- Images can be attached, pasted or dropped for vision models. With llama.cpp, turn them on per preset in the provider's settings tab.
- Text files, PDF and Word (.docx) documents can be attached: their text, and for vision models the pages of a PDF or the pictures of a Word file; conversations can be searched, and exported to Markdown or JSON.
- Any reply can be turned into a benchmark test (« en faire un test »).
- Sampling options are checked against the limits of each engine.
- Markdown is rendered with code highlighting. HTML written by a model is never interpreted.
- Only one engine uses the GPU at a time: the other is unloaded before the answer.

### Benchmark

- **77 tests in 16 categories**:
  - general tasks: code, chat, reasoning, instruction following, summarization, extraction, classification, data analysis, translation;
  - code: security, code style;
  - capability tests: tool calling (including parallel and chained calls), vision, thinking (run twice, thinking on then off);
  - RAG: invented documents, scored by rules;
  - RAG security: instructions hidden in the documents, which the model must not follow.
- **Scoring.** Most tests are scored by rules, the rest by an LLM judge that runs once a model has finished its tests. Full responses are kept, so a saved run can be scored again with another judge.
- **Executed code.** The code a model writes is run in a [bubblewrap](https://github.com/containers/bubblewrap) sandbox (Linux: no network, no personal files, limited memory and time) and its results are compared with the expected ones. Without `bwrap`, or with `BENCHMARK_RUN_CODE=0`, that code is never run and the judge scores it instead.
- **Runs.** Pause and resume, re-run failed tests, edit the test bank from the UI.
- **Repeats.** Run the same tests again with other seeds: the leaderboard then shows the average score and its standard deviation.
- **Three tabs:**
  - **Tests**: start a run;
  - **Comparatif**: leaderboard, provider badge, suggestions by use case;
  - **Runs**: history.
- **Measurement conditions** are stored with each result: power profile, engine version, RAM. Tokens per second are only comparable under the same conditions.
- **Command line.** The same tool runs without the WebUI (see [Benchmark from the command line](#benchmark-from-the-command-line)).

### Arena

- **Blind duels.** Two replies to the same question, side by side, without the model names. You vote A, B, tie or neither, then the names and speeds are revealed.
- **Two sources**: replies already stored by your benchmark runs (nothing is generated), or your own question, answered by two models one after the other.
- **Ranking** (Bradley-Terry), computed from all votes at once, and how often the benchmark's judge agrees with you. Votes never change the benchmark leaderboard.

### Providers

Ollama is always there: it stores the models. You can add other providers:

| Type | What it is | What the WebUI does with it |
|---|---|---|
| **llama.cpp** | `llama-server` in router mode, one preset per model | Keeps `models.ini` in sync with your Ollama models and your own GGUF files. Edits presets (`n-cpu-moe`, `n-gpu-layers`, `ctx-size`, sampling), and can tune `n-cpu-moe` and `ubatch-size` of MoE models by real trials. Restarts the container when needed. |
| **OpenAI-compatible** | any server with `/v1/models` and `/v1/chat/completions` | Chat and benchmark. Reads capabilities from `/props` when the server provides it. Extra controls for Strata (unload/load, settings, model catalog). |
| **Online service** | a free hosted API (OpenRouter `:free`, Groq, an Ollama tunnel on Kaggle…) | You declare the models and their capabilities by hand. The benchmark retries on HTTP 429/503/529, and online results are kept out of the speed records. |

Why llama.cpp next to Ollama: `--n-cpu-moe` keeps the experts of a mixture-of-experts model in RAM, and attention plus KV cache on the GPU. On a 4 GB GPU this makes models like Qwen3-Coder 30B-A3B or Qwen4 35B-A3B usable. Ollama does not offer this.

The **global provider** (Settings → Général) chooses which models the chat and the benchmark offer.

### Settings, logs, monitoring

- **Settings**: one tab each for general settings, benchmark defaults and the Ollama server, plus one tab per added provider. Every tab saves its own fields.
- **Ollama server settings**: the `OLLAMA_*` variables can be edited from the WebUI when Ollama runs from a docker-compose with an `ollama.env` file (see below).
- **Logs page**: one tab per source (Ollama, system journal, each provider container). Secrets in command lines are masked.
- **Monitoring bar** on every page: CPU, RAM, GPU (with temperature), power profile.

## BeaverCode, the coding agent harness (in progress)

BeaverCode lives in its own repository: **[RemyDaubenfeld/BeaverCode](https://github.com/RemyDaubenfeld/BeaverCode)**. It is based on the OpenFox engine. It runs on its own, plugged into a provider, and will mainly be shared as a VS Code / VSCodium extension. It will provide:
- tool calling through MCP servers;
- agents with restricted tools;
- context compaction.

BeaverLab will be able to manage its MCP servers, agents, skills and commands (Plugins page), but BeaverCode will never need BeaverLab to run. The Plugins page is empty for now.

## Requirements

- **Linux** (developed on Ubuntu). The logs page also has Windows and macOS sources, which are untested.
- **Node.js** 22.19+ or 24.11+ (developed with 24). **Python** 3.11 or newer with `httpx`.
- **Ollama**, ideally in Docker. **Docker** is also needed for llama.cpp, for editing Ollama's settings and for container logs.
- **NVIDIA GPU** recommended. Everything also runs on the CPU, slowly.

## Installation

### 1. Ollama

Any Ollama install works. To edit its settings from the WebUI, run it from a docker-compose service that loads an env file, for example:

```yaml
services:
  ollama:
    image: ollama/ollama
    container_name: ollama
    env_file: [ollama.env]          # OLLAMA_* variables only, written by the WebUI
    ports: ["127.0.0.1:11434:11434"]
    volumes: [~/.ollama:/root/.ollama]
    deploy:
      resources:
        reservations:
          devices: [{ driver: nvidia, count: all, capabilities: [gpu] }]
```

Recommended for a small GPU, in `ollama.env`:

```ini
OLLAMA_FLASH_ATTENTION=1
OLLAMA_KV_CACHE_TYPE=q8_0
```

The WebUI finds `ollama.env` next to the docker-compose file, using the container's compose labels. Without this file, the Ollama tab is read-only.

### 2. WebUI

```bash
git clone https://github.com/RemyDaubenfeld/BeaverLab.git
cd BeaverLab/webui
npm install
npm run dev        # http://localhost:3000
```

Use the dev server for now. The production build (`npm run build`) does not work yet: once built, the server looks for `webui/.data/` and `benchmark_tool/` in the wrong place.

### 3. Benchmark

From the root of the repository:

```bash
pip install httpx          # add --break-system-packages on Debian/Ubuntu's system Python
```

Pick the LLM judge in Settings → Benchmark: any Ollama model, or a llama.cpp preset. It scores a model's responses after all of its tests, so it has the GPU to itself: choose the best model your machine can run, even a slow one. It never sees the name of the model it scores. In our own check (36 responses of known quality), Qwen4 35B-A3B ranked 11 tests out of 12 correctly, `gemma4:e4b` 8 and `qwen2.5:3b` 3.

Without that setting, the benchmark looks for an Ollama model named `benchmark-judge` (override with `BENCHMARK_JUDGE`); if there is none, responses are scored by keyword rules only.

### 4. llama.cpp (optional)

Run `llama-server` in router mode with a presets file. The file locations are up to you: the WebUI finds them with `docker inspect`. Four conditions apply:

1. `--models-preset` points to a `models.ini` mounted from the host and **writable by the user running the WebUI**. The WebUI writes it, and keeps a `models.ini.bak` copy.
2. The folder of your own GGUF files is mounted at **`/models`**.
3. Ollama's blobs are mounted from a host path ending in **`models/blobs`**, so presets read Ollama's files without copying them.
4. The container name is entered in the provider form (Settings → Général → add a llama.cpp provider).

```yaml
  llama-server:
    image: ghcr.io/ggml-org/llama.cpp:server-cuda
    container_name: llama-server
    ports: ["127.0.0.1:11435:8080"]
    volumes:
      - ~/.llamacpp/models:/models:ro
      - ~/.llamacpp/models.ini:/models.ini:ro    # read-only for the container; the WebUI writes the host file
      - ~/.ollama/models/blobs:/ollama:ro
    environment:
      - LLAMA_API_KEY=${LLAMA_API_KEY}            # optional; enter the same key in the provider form
    command: --host 0.0.0.0 --port 8080 --models-preset /models.ini --models-max 1
    deploy:
      resources:
        reservations:
          devices: [{ driver: nvidia, count: all, capabilities: [gpu] }]
```

Once the provider is added, every text model in Ollama gets a preset. The preset is created with the model and removed when no model uses its file anymore. MoE models start with all experts in RAM (`n-cpu-moe` = layer count). GGUF files dropped in `/models` get their own preset, read from the file header. Presets you write by hand are kept.

`llama-server` reads `models.ini` only at startup. The WebUI shows a banner with a restart button when the file is newer than the container.

## Benchmark from the command line

```bash
python benchmark_tool/benchmark.py --list-models
python benchmark_tool/benchmark.py --models qwen3:8b gemma4:e4b
python benchmark_tool/benchmark.py --models qwen3:8b --temperature 0.7 --num-ctx model --num-predict 2048 --seed 42
python benchmark_tool/benchmark.py --models qwen3:8b --repeats 3                    # each test 3 times, seeds 42, 43, 44
python benchmark_tool/benchmark.py --plan '{"qwen3:8b": ["chat_explain"]}'          # chosen tests per model
python benchmark_tool/benchmark.py --models llama.cpp/qwen4-35b-a3b-q3ks            # a llama.cpp preset
python benchmark_tool/benchmark.py --manifest                                       # list of tests, as JSON
```

- Without `--tests` or `--plan`, every test the model is capable of runs.
- Defaults (options, judge) come from the WebUI settings.
- A run is written to `benchmark_tool/results/run_<date>.json` and merged into the leaderboard (`benchmark_tool/leaderboard.json`). It shows up in the WebUI.

## Configuration

| Variable | Used by | Default |
|---|---|---|
| `OLLAMA_BASE_URL` | benchmark | `http://localhost:11434` (the WebUI passes its own setting) |
| `LLAMACPP_BASE_URL`, `LLAMACPP_API_KEY` | benchmark | `http://localhost:11435` (the WebUI passes the first llama.cpp provider) |
| `BENCHMARK_JUDGE` | benchmark | `benchmark-judge:latest` |
| `BENCHMARK_RUN_CODE` | benchmark | on (`0`: never run the code written by models) |
| `BENCHMARK_TEMPERATURE`, `BENCHMARK_NUM_CTX`, `BENCHMARK_NUM_PREDICT`, `BENCHMARK_SEED`, `BENCHMARK_THINKING_TIME_LIMIT` | benchmark | see `benchmark_tool/lib/config.py` |
| `BENCHMARK_PYTHON_BIN` | WebUI | `python3` |
| `OLLAMA_DOCKER_CONTAINER` | WebUI | `ollama` |
| `OLLAMA_ENV_FILE` | WebUI | `ollama.env` next to Ollama's docker-compose file |
| `OLLAMA_MODELS` | WebUI | `~/.ollama/models` |
| `OLLAMA_LOG_FILE` | WebUI | Ollama's usual log file; only used without Docker or systemd |

The Ollama address, the providers and the defaults are set in the WebUI and saved to `webui/.data/settings.json`.

**API keys** are stored in that file in plain text. They are never sent to the browser, and they reach the benchmark through environment variables or the file, never as command-line arguments. Keep `webui/.data/` out of version control; it is already in `.gitignore`.

## Project layout

```text
webui/                Nuxt 4 + Vue 3 + Tailwind v4
  app/pages/          chat (webui), models, benchmark, arena, settings, logs, plugins (harness, empty for now)
  app/components/     grouped by page
  server/api/         Nitro endpoints (models, chat, benchmark, providers, settings, logs…)
  server/services/    the logic: Ollama, providers, llama.cpp presets, GGUF header reader, Strata, benchmark runner…
  shared/             code used by both the page and the server (chat option limits, message tree, Arena ranking)
benchmark_tool/
  benchmark.py        CLI and scoring
  client/             clients for Ollama, llama-server and OpenAI-compatible servers
  lib/                config, test bank (tests_bank.json), metrics, exports
  assets/vision/      generated images for the vision tests
```

There are two deliberate backends behind one frontend:
- **Model management** is TypeScript in `webui/server/`, calling Ollama's HTTP API directly.
- **The benchmark** is the Python script, started by the WebUI as a subprocess. It streams one JSON event per line.

`CLAUDE.md` describes the architecture in detail (in French).

## Status

Work in progress:
- model management, chat, benchmark, Arena and providers work day to day;
- next steps: a working production build, then managing [BeaverCode](https://github.com/RemyDaubenfeld/BeaverCode) from the Plugins page.
