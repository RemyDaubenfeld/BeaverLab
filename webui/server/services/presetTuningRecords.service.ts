import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tunedValues, tuningChanges, type TrialResult } from './presetTuning';

// Dernier réglage automatique de chaque preset, pour l'indiquer dans l'onglet du fournisseur (30/12). Gardé hors de
// models.ini : quand les réglages actuels sont déjà les bons, rien n'y est écrit, et un commentaire n'aurait pas
// permis de voir qu'un réglage dont tout dépend (contexte…) a changé depuis.

const RECORDS_PATH = fileURLToPath(new URL('../../.data/preset-tuning.json', import.meta.url));

interface TuningRecord {
  date: string
  values: Record<string, string> // réglages qui comptent, tels que mesurés
  gen?: number
  read?: number
  freeMib?: number
}
export interface TuningMark extends Omit<TuningRecord, 'values'> {
  changed: string[] // réglages modifiés depuis : non vide = réglage à refaire
}

const key = (provider: string, preset: string) => `${provider}\t${preset}`;

function readRecords(): Record<string, TuningRecord> {
  try {
    return JSON.parse(readFileSync(RECORDS_PATH, 'utf-8'));
  } catch {
    return {}; // pas encore de réglage, ou fichier illisible : simple indication, rien n'en dépend
  }
}

/** values : réglages effectifs du preset ([*] compris) une fois le résultat écrit */
export function recordTuning(provider: string, preset: string, values: Record<string, string>, trial: TrialResult): void {
  const records = readRecords();
  records[key(provider, preset)] = { date: new Date().toISOString(), values: tunedValues(values), gen: trial.gen, read: trial.read, freeMib: trial.freeMib };
  mkdirSync(dirname(RECORDS_PATH), { recursive: true });
  writeFileSync(RECORDS_PATH, JSON.stringify(records, null, 2) + '\n', 'utf-8');
}

/** Marque de chaque preset déjà réglé ; un preset du même nom qui lit un autre modèle n'en a pas */
export function tuningMarks(provider: string, common: Record<string, string>, presets: Array<{ name: string, values: Record<string, string> }>): Record<string, TuningMark> {
  const records = readRecords();
  return Object.fromEntries(presets.flatMap((p) => {
    const record = records[key(provider, p.name)];
    if (!record || record.values.model !== p.values.model) return [];
    const { values, ...rest } = record;
    return [[p.name, { ...rest, changed: tuningChanges(values, { ...common, ...p.values }) }]];
  }));
}
