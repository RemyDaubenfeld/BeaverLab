// Recherche du meilleur couple n-cpu-moe / ubatch-size d'un preset MoE. Aucune mesure ici : `measure` fait un essai
// réel (llama-server temporaire, voir presetTuning.service.ts) ; ce fichier choisit quoi essayer, puis garde le meilleur.
//
// Les deux réglages se disputent la même VRAM : baisser n-cpu-moe y remet des experts, monter ubatch-size agrandit
// le bloc de lecture du prompt. Ce qui tient est donc MONOTONE : si (n, ub) déborde, (n - 1, ub) et (n, 2 × ub) aussi.

export interface Trial { cpuMoe: number, ubatch: number }
export interface Measure {
  ok: boolean // false : ne charge pas, ou plante pendant la requête (un modèle peut charger puis planter)
  error?: string
  gen?: number // génération, tok/s
  read?: number // lecture du prompt, tok/s
  freeMib?: number // VRAM libre au plus haut de l'essai
}
export type TrialResult = Trial & Measure;

export interface TuningOptions {
  layers: number // couches du modèle : n-cpu-moe = layers → tous les experts en RAM
  context: number // ctx-size du preset : un ubatch plus grand ne servirait à rien
  current: Trial // réglages actuels, mesurés en premier : on ne propose un changement que s'il gagne vraiment
  marginMib?: number // VRAM à laisser libre
  onTrial?: (result: TrialResult) => void
  // dernier contrôle du gagnant, avec un prompt qui remplit le contexte (trop long pour chaque essai) ; un échec
  // élimine l'essai et passe au suivant
  verify?: (trial: Trial) => Promise<Measure>
}
export interface TuningResult {
  trials: TrialResult[]
  best: TrialResult | null // null : aucun essai ne tient avec la marge
  keepCurrent: boolean // le meilleur ne dépasse pas les réglages actuels au-delà du bruit
}

const START_UBATCH = 512; // défaut de llama-server
const MIN_UBATCH = 128;
const MAX_UBATCH = 4096;
export const MARGIN_MIB = 300; // VRAM laissée libre
const CANDIDATES = 3; // valeurs de n-cpu-moe essayées avec un ubatch plus grand
const MAX_CANDIDATES = 5; // jusqu'à ce nombre tant qu'une couche de plus en RAM peut encore payer (voir étape 3)

// Un seul critère : la durée d'une requête type, lecture ET génération. Comparer d'abord la génération, puis la lecture
// à génération égale, donnait un gagnant différent à chaque réglage (29/12) : pour 1 tok/s, moins que le bruit, il
// écartait une lecture 66 % plus rapide. 2000 tokens lus seulement : dans une conversation, le début est déjà en cache.
const READ_TOKENS = 2000;
const GEN_TOKENS = 500;
const TIME_NOISE = 0.05;
export const requestSec = (t: Measure) => (t.gen && t.read ? READ_TOKENS / t.read + GEN_TOKENS / t.gen : Infinity);

/** Requête type la plus rapide ; à durée égale (au bruit près), celui qui laisse le plus de VRAM libre. */
export function pickBest(trials: TrialResult[], marginMib = MARGIN_MIB): TrialResult | null {
  const safe = trials.filter((t) => t.ok && (t.freeMib ?? 0) >= marginMib);
  if (!safe.length) return null;
  const limit = Math.min(...safe.map(requestSec)) * (1 + TIME_NOISE);
  return safe.filter((t) => requestSec(t) <= limit).reduce((a, b) => ((b.freeMib ?? 0) > (a.freeMib ?? 0) ? b : a));
}

// Sans effet sur la VRAM ni sur la vitesse : échantillonnage, et projecteur d'images gardé sur le processeur
const UNRELATED = new Set(['temp', 'top-k', 'top-p', 'min-p', 'repeat-penalty', 'no-mmproj-offload']);

/** Réglages d'un preset dont dépend le résultat d'un réglage automatique */
export function tunedValues(values: Record<string, string>): Record<string, string> {
  const imagesOnCpu = values['no-mmproj-offload'] === 'true';
  return Object.fromEntries(Object.entries(values).filter(([k]) => !UNRELATED.has(k) && !(k === 'mmproj' && imagesOnCpu)));
}

/** Réglages modifiés, ajoutés ou retirés depuis le réglage automatique : non vide = à refaire */
export function tuningChanges(recorded: Record<string, string>, values: Record<string, string>): string[] {
  const now = tunedValues(values);
  return [...new Set([...Object.keys(recorded), ...Object.keys(now)])].filter((k) => recorded[k] !== now[k]);
}

export async function tunePreset(options: TuningOptions, measure: (trial: Trial) => Promise<Measure>): Promise<TuningResult> {
  const { layers, context, current, marginMib = MARGIN_MIB, onTrial } = options;
  const trials: TrialResult[] = [];
  // Une VRAM trop juste compte comme un débordement : tout ce qui est plus lourd en laisserait encore moins
  const safe = (t: TrialResult) => t.ok && (t.freeMib ?? 0) >= marginMib;
  const attempt = async (cpuMoe: number, ubatch: number): Promise<boolean> => {
    let t = trials.find((x) => x.cpuMoe === cpuMoe && x.ubatch === ubatch);
    if (!t) {
      t = { cpuMoe, ubatch, ...(await measure({ cpuMoe, ubatch })) };
      trials.push(t);
      onTrial?.(t);
    }
    return safe(t);
  };

  // 0. Réglages actuels, comme point de comparaison
  await attempt(current.cpuMoe, current.ubatch);

  // 1. Point de départ qui tient. Les réglages actuels s'ils tiennent : tout ce qui est plus léger tient aussi, inutile
  //    de l'essayer. Sinon tous les experts en RAM, le cas le plus léger ; s'il déborde, seul un ubatch plus petit aide
  const now = trials[0]!;
  let base = Math.min(START_UBATCH, context);
  // actuels avec un ubatch plus petit que `base` : vérifier d'abord que leur n-cpu-moe tient aussi avec `base`
  const fromCurrent = safe(now) && (current.ubatch >= base || (await attempt(current.cpuMoe, base)));
  if (!fromCurrent) {
    while (!(await attempt(layers, base)) && base > MIN_UBATCH) base = Math.max(MIN_UBATCH, base / 2);
  }
  if (fromCurrent || trials.some((t) => t.cpuMoe === layers && t.ubatch === base && safe(t))) {
    // 2. Plus petit n-cpu-moe qui tient : pas doublé jusqu'à un échec, puis dichotomie (peu d'essais même sur une
    //    grosse carte, où des dizaines de couches tiennent). Un débordement déjà constaté borne la recherche
    let fits = fromCurrent ? current.cpuMoe : layers;
    let fails = Math.max(-1, ...trials.filter((t) => !safe(t) && t.ubatch <= base).map((t) => t.cpuMoe));
    for (let step = 1; fits - fails > 1; step *= 2) {
      const n = Math.max(fails + 1, fits - step);
      if (await attempt(n, base)) fits = n;
      else { fails = n; break; }
    }
    while (fits - fails > 1) {
      const n = Math.floor((fits + fails) / 2);
      if (await attempt(n, base)) fits = n;
      else fails = n;
    }

    // 3. ubatch plus grand pour les premières valeurs qui tiennent. Une valeur de plus libère de la VRAM : elle
    //    accepte au moins l'ubatch de la précédente, inutile de lui refaire essayer les plus petits
    let ubatch = base;
    const largest = Math.min(MAX_UBATCH, context);
    // Au-delà des premières valeurs, continuer tant qu'un ubatch plus grand peut encore tenir avec la marge.
    // Constaté le 29/12 (Qwen4 Q3_K_S) : même génération de 37 à 41, et l'ubatch 2048 ne laisse la marge qu'à partir de 40
    const worthMore = () => {
      const best = pickBest(trials, marginMib);
      return !best || best.ubatch * 2 <= largest;
    };
    for (let n = fits; n <= Math.min(layers, fits + MAX_CANDIDATES - 1); n++) {
      if (n >= fits + CANDIDATES && !worthMore()) break;
      if (!(await attempt(n, ubatch))) continue;
      while (ubatch * 2 <= largest && (await attempt(n, ubatch * 2))) ubatch *= 2;
    }
  }

  let best = pickBest(trials, marginMib);
  while (best && options.verify) {
    const full = await options.verify({ cpuMoe: best.cpuMoe, ubatch: best.ubatch });
    // la VRAM libre retenue est la plus basse des deux mesures ; les vitesses restent celles de l'essai, comparables
    best.freeMib = Math.min(best.freeMib ?? 0, full.freeMib ?? best.freeMib ?? 0);
    if (!full.ok) Object.assign(best, { ok: false, error: `contexte plein : ${full.error ?? 'échec'}` });
    onTrial?.(best);
    if (best.ok && best.freeMib >= marginMib) break;
    best = pickBest(trials, marginMib);
  }
  const currentIsSafe = safe(now);
  const gains = !!best && requestSec(best) < requestSec(now) * (1 - TIME_NOISE);
  return { trials, best, keepCurrent: currentIsSafe && !gains };
}
