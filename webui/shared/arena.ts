// Arena : tirage des duels et classement (fonctions pures, testées par `node --test shared/arena.test.ts`).
// Un duel oppose les réponses de deux modèles à la même question ; l'utilisateur vote sans savoir qui a écrit quoi.

export type Vote = 'a' | 'b' | 'tie' | 'none'; // none = « aucune des deux »
export const VOTES: Vote[] = ['a', 'b', 'tie', 'none'];

export interface DuelSide {
  model: string // nom au comparatif, préfixe du fournisseur compris (« llama.cpp/… »)
  provider: string // « Ollama », ou le nom du fournisseur ajouté
  ollama_model: string | null // même modèle dans Ollama (presets llama.cpp)
  response: string
  judge_score: number | null
  tokens: number
  tokens_per_sec: number
  elapsed_sec: number
  thinking?: string // réflexion, montrée après le vote (duels sur une question seulement)
  cut?: boolean // réponse coupée par la limite de tokens
}

export interface Duel {
  id: string
  source: 'benchmark' | 'question' // réponses d'un run, ou à une question posée dans l'Arena
  key: string // question et réglages, seed comprise : voir Entry
  test: { id: string, label: string, category: string }
  question: string
  a: DuelSide
  b: DuelSide
  created_at: string
  vote: Vote | null // null = pas encore voté : la page ne reçoit pas les noms
  voted_at: string | null
}

/** Réponse enregistrée qui peut entrer dans un duel ; `key` : deux réponses ne se comparent qu'à clé égale. */
export interface Entry { key: string, test_id: string, side: DuelSide }

type Voted = Pick<Duel, 'key' | 'vote'> & { test: { id: string }, a: { model: string, judge_score: number | null }, b: { model: string, judge_score: number | null } };

const pairId = (key: string, m1: string, m2: string) => JSON.stringify([key, ...[m1, m2].sort()]);
export const duelPairId = (d: { key: string, a: { model: string }, b: { model: string } }) => pairId(d.key, d.a.model, d.b.model);

/** Duels encore possibles : même question, mêmes réglages, deux modèles vraiment différents, réponses différentes. */
export function possiblePairs(entries: Entry[], excluded: Set<string>): Array<[Entry, Entry]> {
  const byKey = new Map<string, Entry[]>();
  for (const e of entries) byKey.set(e.key, [...(byKey.get(e.key) ?? []), e]);
  const pairs: Array<[Entry, Entry]> = [];
  for (const group of byKey.values()) {
    for (let i = 0; i < group.length; i++) {
      for (const y of group.slice(i + 1)) {
        const x = group[i]!;
        // le même modèle chez deux fournisseurs : rien à départager
        const same = (x.side.ollama_model ?? x.side.model) === (y.side.ollama_model ?? y.side.model);
        if (same || x.side.response.trim() === y.side.response.trim()) continue;
        if (!excluded.has(pairId(x.key, x.side.model, y.side.model))) pairs.push([x, y]);
      }
    }
  }
  return pairs;
}

/**
 * Prochain duel : d'abord les modèles qui en ont le moins, puis les questions les moins vues, puis le hasard. Le côté
 * est tiré au sort lui aussi. null = plus rien à opposer.
 */
export function drawPair(pairs: Array<[Entry, Entry]>, done: Voted[], random: () => number = Math.random): [Entry, Entry] | null {
  const models = new Map<string, number>();
  const tests = new Map<string, number>();
  const add = (map: Map<string, number>, k: string) => map.set(k, (map.get(k) ?? 0) + 1);
  for (const d of done) {
    add(models, d.a.model);
    add(models, d.b.model);
    add(tests, d.test.id);
  }
  let best: Array<[Entry, Entry]> = [];
  let bestRank = [Infinity, Infinity];
  for (const pair of pairs) {
    const rank = [(models.get(pair[0].side.model) ?? 0) + (models.get(pair[1].side.model) ?? 0), tests.get(pair[0].test_id) ?? 0];
    const diff = rank[0]! - bestRank[0]! || rank[1]! - bestRank[1]!;
    if (diff > 0) continue;
    if (diff < 0) {
      best = [];
      bestRank = rank;
    }
    best.push(pair);
  }
  if (!best.length) return null;
  const [x, y] = best[Math.floor(random() * best.length)]!;
  return random() < 0.5 ? [x, y] : [y, x];
}

/**
 * Complète un choix de deux modèles (null = au hasard) avec ceux qui ont le moins de duels. Jamais deux fois le même
 * modèle, même sous deux noms (Ollama et preset llama.cpp). null = pas assez de modèles.
 */
export function pickModels<M extends { name: string, ollama_model: string | null }>(
  chosen: [string | null, string | null], available: M[], done: Voted[], random: () => number = Math.random): [M, M] | null {
  const count = (m: M) => done.filter((d) => d.a.model === m.name || d.b.model === m.name).length;
  const picked = chosen.map((name) => available.find((m) => m.name === name) ?? null);
  for (const i of [0, 1]) {
    if (picked[i]) continue;
    const other = picked[1 - i];
    const free = available.filter((m) => !other || (m.ollama_model ?? m.name) !== (other.ollama_model ?? other.name));
    const least = Math.min(...free.map(count));
    const candidates = free.filter((m) => count(m) === least);
    picked[i] = candidates[Math.floor(random() * candidates.length)] ?? null;
  }
  return picked[0] && picked[1] ? [picked[0], picked[1]] : null;
}

export interface RankingRow {
  model: string
  score: number
  duels: number
  wins: number
  ties: number
  losses: number
  none: number // « aucune des deux » : compté à part, sans effet sur le score
  provisional: boolean
}

/** En dessous, le score bouge encore trop à chaque vote. */
export const PROVISIONAL_DUELS = 10;

/**
 * Classement de Bradley-Terry : la force de chaque modèle est celle qui explique le mieux TOUS les votes à la fois. Elle
 * ne dépend pas de leur ordre, contrairement à l'Elo. Égalité = une demi-victoire chacun. Chaque modèle a en plus une
 * égalité fictive contre un adversaire moyen : sans elle, un modèle qui a tout gagné aurait une force infinie.
 * Score affiché à l'échelle des échecs : 1000 = moyen, 400 points d'écart = dix victoires pour une défaite.
 */
export function ranking(duels: Voted[]): RankingRow[] {
  const rows = new Map<string, RankingRow>();
  const row = (model: string) => {
    if (!rows.has(model)) rows.set(model, { model, score: 1000, duels: 0, wins: 0, ties: 0, losses: 0, none: 0, provisional: true });
    return rows.get(model)!;
  };
  const opponents = new Map<string, string[]>();
  for (const d of duels) {
    if (!d.vote) continue;
    const [a, b] = [row(d.a.model), row(d.b.model)];
    if (d.vote === 'none') {
      a.none++;
      b.none++;
      continue;
    }
    a.duels++;
    b.duels++;
    opponents.set(a.model, [...(opponents.get(a.model) ?? []), b.model]);
    opponents.set(b.model, [...(opponents.get(b.model) ?? []), a.model]);
    if (d.vote === 'tie') {
      a.ties++;
      b.ties++;
    } else {
      const [winner, loser] = d.vote === 'a' ? [a, b] : [b, a];
      winner.wins++;
      loser.losses++;
    }
  }

  const strength = new Map([...rows.keys()].map((m) => [m, 1]));
  for (let i = 0; i < 2000; i++) {
    let change = 0;
    for (const r of rows.values()) {
      const old = strength.get(r.model)!;
      const expected = (opponents.get(r.model) ?? []).reduce((s, o) => s + 1 / (old + strength.get(o)!), 1 / (old + 1));
      const next = (r.wins + r.ties / 2 + 0.5) / expected;
      strength.set(r.model, next);
      change = Math.max(change, Math.abs(Math.log(next / old)));
    }
    if (change < 1e-7) break;
  }
  for (const r of rows.values()) {
    r.score = Math.round(1000 + 400 * Math.log10(strength.get(r.model)!));
    r.provisional = r.duels < PROVISIONAL_DUELS;
  }
  return [...rows.values()].sort((x, y) => y.score - x.score || y.duels - x.duels || x.model.localeCompare(y.model));
}

/** Le juge du benchmark préfère-t-il la même réponse ? null si l'un des deux n'a pas de préférence. */
export function judgeAgrees(d: Voted): boolean | null {
  if ((d.vote !== 'a' && d.vote !== 'b') || d.a.judge_score == null || d.b.judge_score == null || d.a.judge_score === d.b.judge_score) return null;
  return (d.a.judge_score > d.b.judge_score) === (d.vote === 'a');
}

export function judgeAgreement(duels: Voted[]): { agreed: number, total: number } {
  const compared = duels.map(judgeAgrees).filter((x) => x !== null);
  return { agreed: compared.filter(Boolean).length, total: compared.length };
}
