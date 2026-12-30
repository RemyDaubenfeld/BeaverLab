import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { TestBankEntry } from '../types/benchmark';

// webui/server/services/testsBank.service.ts -> repo root/benchmark_tool/lib/tests_bank.json
// Fichier partagé avec benchmark_tool/lib/tests_bank.py (voir sa docstring) :
// on lit/écrit directement le JSON, aucun aller-retour par un process Python
// n'est nécessaire pour du CRUD pur.
const TESTS_BANK_PATH = fileURLToPath(new URL('../../../benchmark_tool/lib/tests_bank.json', import.meta.url));

// Catégories fixes reconnues par le reste du système (labels, regroupement par
// capacité, capacités requises — voir BenchmarkRunner.vue). On ne permet pas
// d'en créer de nouvelles depuis l'UI : une catégorie inconnue n'aurait ni
// libellé ni regroupement côté frontend.
export const KNOWN_CATEGORIES = [
  'code',
  'chat',
  'reasoning',
  'instruction_following',
  'summarization',
  'structured_extraction',
  'classification',
  'data_analysis',
  'translation',
  'security',
  'code_style',
  'tool_calling',
  'vision',
  'thinking',
  'rag',
  'rag_security',
] as const;

type TestsBank = Record<string, TestBankEntry[]>;

// Entrée de la banque à partir du corps d'une requête (création ou modification depuis « Gérer les tests ») : TOUS
// les champs que benchmark.py lit, et seulement eux. Avant le 28/12, les routes recopiaient une liste figée d'avant le
// RAG : modifier un test RAG depuis la WebUI effaçait ses extraits, mots-clés interdits et refus attendu.
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') && v.length ? v : undefined;
const plainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function toBankEntry(test: Record<string, any>): TestBankEntry {
  // forbidden gardé même vide (les tests RAG l'écrivent toujours, la banque ne change pas à l'enregistrement)
  const forbidden = Array.isArray(test.checks?.forbidden) && test.checks.forbidden.every((x: unknown) => typeof x === 'string') ? test.checks.forbidden : undefined;
  const passages = strings(test.passages);
  const images = strings(test.images);
  const callList = (v: unknown) => Array.isArray(v)
    && v.every((c: unknown) => plainObject(c) && typeof c.name === 'string' && (c.args === undefined || plainObject(c.args)))
    ? v as Array<{ name: string; args?: Record<string, unknown> }> : undefined;
  const calls = callList(test.expected_calls);
  const chain = callList(test.expected_chain);
  // chaque cas : une expression, et soit la valeur attendue (null compris), soit l'exception attendue
  const code = test.code_tests;
  const codeTests = plainObject(code) && typeof code.name === 'string' && /^[A-Za-z_]\w*$/.test(code.name)
    && Array.isArray(code.cases) && code.cases.length
    && code.cases.every((c: unknown) => plainObject(c) && typeof c.name === 'string' && typeof c.expr === 'string'
      && (c.setup === undefined || typeof c.setup === 'string') && ('expected' in c || typeof c.raises === 'string'))
    ? code as TestBankEntry['code_tests'] : undefined;
  const patterns = Array.isArray(test.expected_patterns) && test.expected_patterns.length
    && test.expected_patterns.every((p: unknown) => plainObject(p) && typeof p.name === 'string' && typeof p.pattern === 'string')
    ? test.expected_patterns as TestBankEntry['expected_patterns'] : undefined;
  // vérification exacte mal formée : refusée, sinon elle disparaîtrait sans un mot à l'enregistrement
  if (test.code_tests !== undefined && !codeTests) {
    throw createError({ statusCode: 400, statusMessage: 'code_tests : un nom de fonction, et des cas avec name, expr, et expected ou raises' });
  }
  if (test.expected_patterns !== undefined && !patterns) {
    throw createError({ statusCode: 400, statusMessage: 'expected_patterns : une liste de { name, pattern }' });
  }
  return {
    id: test.id,
    label: test.label,
    prompt: test.prompt,
    checks: {
      rules: strings(test.checks?.rules) ?? [],
      judge_criteria: typeof test.checks?.judge_criteria === 'string' ? test.checks.judge_criteria : '',
      ...(forbidden ? { forbidden } : {}),
    },
    ...(passages ? { passages } : {}),
    ...(test.expect_refusal === true ? { expect_refusal: true } : {}),
    ...(test.rules_only === true ? { rules_only: true } : {}),
    ...(plainObject(test.expected_json) && Object.keys(test.expected_json).length ? { expected_json: test.expected_json } : {}),
    ...(codeTests ? { code_tests: codeTests } : {}),
    ...(patterns ? { expected_patterns: patterns } : {}),
    ...(Array.isArray(test.tools) && test.tools.length ? { tools: test.tools } : {}),
    ...(typeof test.expected_tool === 'string' && test.expected_tool ? { expected_tool: test.expected_tool } : {}),
    ...(plainObject(test.expected_args) && Object.keys(test.expected_args).length ? { expected_args: test.expected_args } : {}),
    ...(calls?.length ? { expected_calls: calls } : {}),
    ...(chain?.length ? { expected_chain: chain } : {}),
    ...(plainObject(test.tool_results) && Object.keys(test.tool_results).length ? { tool_results: test.tool_results } : {}),
    ...(test.expect_no_call === true ? { expect_no_call: true } : {}),
    ...(typeof test.expected_answer === 'string' && test.expected_answer ? { expected_answer: test.expected_answer } : {}),
    ...(images ? { images } : {}),
  };
}

async function readBank(): Promise<TestsBank> {
  const raw = await readFile(TESTS_BANK_PATH, 'utf-8');
  return JSON.parse(raw);
}

async function writeBank(bank: TestsBank): Promise<void> {
  await writeFile(TESTS_BANK_PATH, JSON.stringify(bank, null, 2) + '\n', 'utf-8');
}

export async function listTests(): Promise<TestsBank> {
  return readBank();
}

export async function createTest(category: string, test: TestBankEntry): Promise<void> {
  if (!KNOWN_CATEGORIES.includes(category as (typeof KNOWN_CATEGORIES)[number])) {
    throw new Error(`Catégorie inconnue : ${category}`);
  }
  const bank = await readBank();
  const allIds = Object.values(bank).flat().map((t) => t.id);
  if (allIds.includes(test.id)) {
    throw new Error(`Un test avec l'id "${test.id}" existe déjà`);
  }
  bank[category] ??= [];
  bank[category].push(test);
  await writeBank(bank);
}

export async function updateTest(originalId: string, category: string, test: TestBankEntry): Promise<void> {
  if (!KNOWN_CATEGORIES.includes(category as (typeof KNOWN_CATEGORIES)[number])) {
    throw new Error(`Catégorie inconnue : ${category}`);
  }
  const bank = await readBank();
  if (test.id !== originalId) {
    const allIds = Object.values(bank).flat().map((t) => t.id);
    if (allIds.includes(test.id)) {
      throw new Error(`Un test avec l'id "${test.id}" existe déjà`);
    }
  }

  let found = false;
  for (const key of Object.keys(bank)) {
    const idx = bank[key].findIndex((t) => t.id === originalId);
    if (idx !== -1) {
      // même catégorie : le test garde sa place
      if (key === category) bank[key][idx] = test;
      else {
        bank[key].splice(idx, 1);
        (bank[category] ??= []).push(test);
      }
      found = true;
      break;
    }
  }
  if (!found) throw new Error(`Test "${originalId}" introuvable`);

  await writeBank(bank);
}

export async function deleteTest(id: string): Promise<void> {
  const bank = await readBank();
  let found = false;
  for (const key of Object.keys(bank)) {
    const idx = bank[key].findIndex((t) => t.id === id);
    if (idx !== -1) {
      bank[key].splice(idx, 1);
      found = true;
      break;
    }
  }
  if (!found) throw new Error(`Test "${id}" introuvable`);
  await writeBank(bank);
}
