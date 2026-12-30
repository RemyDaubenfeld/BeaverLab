import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESULTS_DIR } from './benchmark.service';
import { listTests } from './testsBank.service';
import type { BenchmarkRunFile } from '../types/benchmark';
import { drawPair, duelPairId, judgeAgreement, possiblePairs, ranking, VOTES, type Duel, type DuelSide, type Entry, type Vote } from '#shared/arena';

// --- Arena : duels à l'aveugle entre réponses déjà enregistrées par le benchmark ---------------------------------
// (duels sur une question posée dans l'Arena : arenaQuestion.service.ts)
// Rien n'est recalculé : les runs gardent la réponse entière depuis le 30/12 (avant : 300 caractères, inutilisables).
// Un fichier par duel dans .data/arena/. Le duel en attente y est aussi (recharger la page ne le change pas), mais la
// page n'en reçoit que la question et les deux textes : les noms ne partent qu'après le vote.

const ARENA_DIR = fileURLToPath(new URL('../../.data/arena', import.meta.url));
const ID_RE = /^[\w-]{1,80}$/;

const fail = (statusCode: number, statusMessage: string): never => {
  throw createError({ statusCode, statusMessage });
};

// Une opération à la fois : deux clics rapprochés ne créent pas deux duels en attente, ni deux votes
let queue: Promise<unknown> = Promise.resolve();
export function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

export function duelPath(id: string): string {
  if (!ID_RE.test(id)) fail(400, 'Identifiant de duel invalide');
  return join(ARENA_DIR, `${id}.json`);
}

export async function readDuels(): Promise<Duel[]> {
  const files = await readdir(ARENA_DIR).catch(() => [] as string[]);
  const duels = await Promise.all(files.filter((f) => f.endsWith('.json')).map(async (f) => {
    try {
      return JSON.parse(await readFile(join(ARENA_DIR, f), 'utf-8')) as Duel;
    } catch {
      return null; // fichier abîmé : ignoré, les autres duels comptent toujours
    }
  }));
  return duels.filter((d) => d !== null);
}

// écrit à côté puis renommé : jamais de duel à moitié écrit
export async function writeDuel(duel: Duel): Promise<void> {
  await mkdir(ARENA_DIR, { recursive: true });
  const path = duelPath(duel.id);
  await writeFile(`${path}.tmp`, JSON.stringify(duel, null, 2) + '\n', 'utf-8');
  await rename(`${path}.tmp`, path);
}

// --- Réponses utilisables ---

type RunEntry = Entry & { at: string };
const runCache = new Map<string, { mtimeMs: number, entries: RunEntry[] }>();

/** Réponses d'un run notées par le juge (les tests vérifiés exactement ont une bonne réponse : rien à préférer). */
function entriesOfRun(run: BenchmarkRunFile): RunEntry[] {
  return (run.models ?? []).flatMap((m) => m.tests
    .filter((t) => t.response?.trim() && !t.error && !t.judge_pending && t.judge_score != null)
    .map((t) => {
      const options = (t.options ?? {}) as Record<string, unknown>;
      return {
        // question + réglages, seed comprise (clés triées)
        key: JSON.stringify([t.test_id, Object.keys(options).sort().map((k) => [k, options[k]])]),
        test_id: t.test_id,
        at: t.tested_at ?? m.timestamp ?? '',
        side: {
          model: m.model, provider: m.backend ? (m.backend.name ?? 'llama.cpp') : 'Ollama', ollama_model: m.ollama_model ?? null,
          response: t.response!, judge_score: t.judge_score ?? null,
          tokens: t.tokens, tokens_per_sec: t.tokens_per_sec, elapsed_sec: t.elapsed_sec,
        },
      };
    }));
}

/** Toutes les réponses utilisables ; test repassé avec les mêmes réglages : la plus récente. */
async function loadEntries(): Promise<Entry[]> {
  const files = (await readdir(RESULTS_DIR).catch(() => [] as string[])).filter((f) => f.endsWith('.json'));
  for (const known of runCache.keys()) if (!files.includes(known)) runCache.delete(known);
  const latest = new Map<string, RunEntry>();
  for (const file of files) {
    try {
      const { mtimeMs } = await stat(join(RESULTS_DIR, file));
      if (runCache.get(file)?.mtimeMs !== mtimeMs) {
        runCache.set(file, { mtimeMs, entries: entriesOfRun(JSON.parse(await readFile(join(RESULTS_DIR, file), 'utf-8'))) });
      }
    } catch {
      continue; // run en cours d'écriture ou abîmé : relu la prochaine fois
    }
    for (const e of runCache.get(file)!.entries) {
      const id = JSON.stringify([e.key, e.side.model]);
      if (!latest.has(id) || latest.get(id)!.at < e.at) latest.set(id, e);
    }
  }
  return [...latest.values()];
}

// --- Duels ---

const skipped = new Set<string>(); // duels passés : ils reviennent après un redémarrage, ou quand il ne reste qu'eux

async function pairsLeft(duels: Duel[]) {
  // test supprimé depuis : question perdue ; test avec une image : elle ne serait pas montrée dans le duel
  const tests = new Map(Object.entries(await listTests()).flatMap(([category, list]) =>
    list.filter((t) => !t.images?.length).map((t) => [t.id, { id: t.id, label: t.label, category, prompt: t.prompt }] as const)));
  const entries = (await loadEntries()).filter((e) => tests.has(e.test_id));
  return { tests, pairs: possiblePairs(entries, new Set(duels.filter((d) => d.vote).map(duelPairId))) };
}

/** Ce que la page reçoit avant le vote : rien qui désigne un modèle. */
export const blind = (d: Duel) => {
  const text = ({ response, cut }: DuelSide) => ({ response, cut });
  return { id: d.id, source: d.source, test: d.test, question: d.question, a: text(d.a), b: text(d.b), vote: null };
};

/** Duel en attente, ou un nouveau (null : plus rien à opposer). `skip` = id du duel à passer. */
export const nextDuel = (skip?: unknown) => exclusive(async () => {
  const duels = await readDuels();
  const pending = duels.find((d) => !d.vote && d.source === 'benchmark');
  if (pending && pending.id !== skip) return blind(pending);

  const { tests, pairs } = await pairsLeft(duels);
  if (pending) {
    skipped.add(duelPairId(pending));
    await rm(duelPath(pending.id), { force: true });
  }
  const isSkipped = ([x, y]: [Entry, Entry]) => skipped.has(duelPairId({ key: x.key, a: x.side, b: y.side }));
  let choice = pairs.filter((p) => !isSkipped(p));
  if (!choice.length) {
    skipped.clear();
    choice = pairs;
  }
  const drawn = drawPair(choice, duels.filter((d) => d.vote));
  if (!drawn) return null;
  const test = tests.get(drawn[0].test_id)!;
  const duel: Duel = {
    id: randomUUID(), source: 'benchmark', key: drawn[0].key,
    test: { id: test.id, label: test.label, category: test.category },
    question: test.prompt, a: drawn[0].side, b: drawn[1].side,
    created_at: new Date().toISOString(), vote: null, voted_at: null,
  };
  await writeDuel(duel);
  return blind(duel);
});

async function findDuel(id: string): Promise<Duel> {
  const raw = await readFile(duelPath(id), 'utf-8').catch(() => fail(404, 'Duel introuvable'));
  return JSON.parse(raw);
}

export const voteDuel = (id: string, vote: unknown) => exclusive(async () => {
  if (!VOTES.includes(vote as Vote)) fail(400, 'Vote inconnu');
  const duel = await findDuel(id);
  if (duel.vote) fail(409, 'Ce duel a déjà un vote : annule-le dans l\'historique pour le refaire');
  duel.vote = vote as Vote;
  duel.voted_at = new Date().toISOString();
  await writeDuel(duel);
  return duel;
});

export async function getDuel(id: string): Promise<Duel> {
  const duel = await findDuel(id);
  if (!duel.vote) fail(403, 'Duel sans vote : les modèles restent cachés');
  return duel;
}

/** Annule un vote : le duel disparaît et pourra être tiré de nouveau. */
export const deleteDuel = (id: string) => exclusive(async () => {
  await getDuel(id); // jamais le duel en attente
  await rm(duelPath(id), { force: true });
});

/** Classement, accord avec le juge et historique (sans les textes, relus un par un). */
export async function arenaSummary() {
  const duels = await readDuels();
  const voted = duels.filter((d) => d.vote).sort((x, y) => y.voted_at!.localeCompare(x.voted_at!));
  const { pairs } = await pairsLeft(duels);
  const light = ({ response: _text, thinking: _thinking, ...side }: DuelSide) => side;
  return {
    ranking: ranking(voted).map((r) => ({ ...r, provider: voted.flatMap((d) => [d.a, d.b]).find((s) => s.model === r.model)!.provider })),
    judge: judgeAgreement(voted),
    remaining: pairs.length,
    duels: voted.map(({ question: _question, key: _key, ...d }) => ({ ...d, a: light(d.a), b: light(d.b) })),
  };
}
