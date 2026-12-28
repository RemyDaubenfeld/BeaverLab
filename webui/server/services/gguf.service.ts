import { open, stat } from 'node:fs/promises';

// --- Lecture de l'en-tête d'un fichier GGUF (22/12) ---------------------------------------------------------
//
// Pour les GGUF posés à la main dans le dossier de llama.cpp (~/.llamacpp/models), sans passer par Ollama : il faut
// leur architecture, leur nombre de couches et d'experts (preset : n-cpu-moe), leur contexte et leur quantification
// (liste de l'onglet Modèles). Tout est dans l'en-tête : une suite de paires clé/valeur au début du fichier. Seul
// l'en-tête est lu (quelques Mo, surtout le vocabulaire), jamais les poids. Format :
// https://github.com/ggml-org/ggml/blob/master/docs/gguf.md

export interface GgufInfo {
  architecture: string | null
  name: string | null // general.name
  type: string | null // general.type : « model », « mmproj », « adapter »… (absent des anciens fichiers)
  size_label: string | null // general.size_label, ex. « 30B-A3B », « 256x23B »
  file_type: number | null // general.file_type (quantification dominante, numéro de llama.cpp)
  block_count: number | null
  expert_count: number | null
  expert_used_count: number | null
  context_length: number | null
  embedding_length: number | null
  pooling: boolean // <arch>.pooling_type présent : modèle d'embedding
  split_count: number | null
  split_no: number | null
  // d'après tokenizer.chat_template (approximation de ce que fait llama-server) : le modèle sait appeler des
  // outils / réfléchir. Sert à proposer les bons tests au Benchmark ; le script Python revérifie au chargement
  template_tools: boolean
  template_thinking: boolean
}

// taille en octets des types scalaires (numéros du format GGUF)
const SCALAR_SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
const MAX_HEADER = 256 * 1024 * 1024; // garde-fou : un en-tête plus gros n'est pas un GGUF sain

// Lecture séquentielle par blocs : le vocabulaire (150 000 chaînes et plus) peut peser plusieurs Mo
class Reader {
  private buf = Buffer.alloc(0);
  private pos = 0; // position dans buf
  private fileOffset = 0; // position dans le fichier du début de buf
  constructor(private fh: Awaited<ReturnType<typeof open>>) {}

  private async need(n: number): Promise<void> {
    if (this.pos + n <= this.buf.length) return;
    if (this.fileOffset + this.pos + n > MAX_HEADER) throw new Error('en-tête GGUF trop grand');
    const keep = this.buf.subarray(this.pos);
    const chunk = Buffer.alloc(Math.max(n, 4 * 1024 * 1024));
    const { bytesRead } = await this.fh.read(chunk, 0, chunk.length, this.fileOffset + this.buf.length);
    this.fileOffset += this.pos;
    this.buf = Buffer.concat([keep, chunk.subarray(0, bytesRead)]);
    this.pos = 0;
    if (this.buf.length < n) throw new Error('fichier GGUF tronqué (téléchargement en cours ?)');
  }

  async bytes(n: number): Promise<Buffer> {
    await this.need(n);
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  async u32(): Promise<number> { return (await this.bytes(4)).readUInt32LE(0); }
  async u64(): Promise<number> { return Number((await this.bytes(8)).readBigUInt64LE(0)); }
  async str(): Promise<string> { return (await this.bytes(await this.u64())).toString('utf-8'); }

  async skip(n: number): Promise<void> {
    // saut sans tout garder en mémoire (tableaux de nombres du vocabulaire)
    while (n > 0) {
      const step = Math.min(n, 4 * 1024 * 1024);
      await this.bytes(step);
      n -= step;
    }
  }

  async scalar(type: number): Promise<number | boolean> {
    const b = await this.bytes(SCALAR_SIZE[type]!);
    switch (type) {
      case 0: return b.readUInt8(0);
      case 1: return b.readInt8(0);
      case 2: return b.readUInt16LE(0);
      case 3: return b.readInt16LE(0);
      case 4: return b.readUInt32LE(0);
      case 5: return b.readInt32LE(0);
      case 6: return b.readFloatLE(0);
      case 7: return b.readUInt8(0) !== 0;
      case 10: return Number(b.readBigUInt64LE(0));
      case 11: return Number(b.readBigInt64LE(0));
      default: return b.readDoubleLE(0);
    }
  }
}

async function readValue(r: Reader, type: number): Promise<unknown> {
  if (type === 8) return r.str();
  if (type === 9) {
    const itemType = await r.u32();
    const count = await r.u64();
    if (itemType === 8) for (let i = 0; i < count; i++) await r.str(); // tableaux de chaînes : ignorés (vocabulaire)
    else if (SCALAR_SIZE[itemType]) await r.skip(SCALAR_SIZE[itemType]! * count);
    else throw new Error(`type de tableau GGUF inconnu : ${itemType}`);
    return undefined;
  }
  if (SCALAR_SIZE[type] === undefined) throw new Error(`type GGUF inconnu : ${type}`);
  return r.scalar(type);
}

const cache = new Map<string, { key: string, info: GgufInfo }>(); // par chemin, invalidé si taille ou date changent

/** En-tête d'un fichier GGUF. Lève une erreur si ce n'est pas un GGUF lisible (ou s'il est encore incomplet). */
export async function readGgufInfo(path: string): Promise<GgufInfo> {
  const st = await stat(path);
  const key = `${st.size}:${st.mtimeMs}`;
  const hit = cache.get(path);
  if (hit?.key === key) return hit.info;

  const fh = await open(path, 'r');
  try {
    const r = new Reader(fh);
    if ((await r.bytes(4)).toString('latin1') !== 'GGUF') throw new Error('pas un fichier GGUF');
    const version = await r.u32();
    if (version < 2) throw new Error(`GGUF version ${version} non prise en charge`);
    await r.u64(); // nombre de tenseurs
    const kvCount = await r.u64();
    const kv: Record<string, unknown> = {};
    for (let i = 0; i < kvCount; i++) {
      const k = await r.str();
      kv[k] = await readValue(r, await r.u32());
    }
    const arch = typeof kv['general.architecture'] === 'string' ? (kv['general.architecture'] as string) : null;
    const num = (k: string) => (typeof kv[k] === 'number' ? (kv[k] as number) : null);
    const txt = (k: string) => (typeof kv[k] === 'string' ? (kv[k] as string) : null);
    const info: GgufInfo = {
      architecture: arch,
      name: txt('general.name'),
      type: txt('general.type'),
      size_label: txt('general.size_label'),
      file_type: num('general.file_type'),
      block_count: arch ? num(`${arch}.block_count`) : null,
      expert_count: arch ? num(`${arch}.expert_count`) : null,
      expert_used_count: arch ? num(`${arch}.expert_used_count`) : null,
      context_length: arch ? num(`${arch}.context_length`) : null,
      embedding_length: arch ? num(`${arch}.embedding_length`) : null,
      pooling: !!arch && `${arch}.pooling_type` in kv,
      split_count: num('split.count'),
      split_no: num('split.no'),
      template_tools: /\btools\b/.test(txt('tokenizer.chat_template') ?? ''),
      template_thinking: /<think>|enable_thinking|reasoning_content/.test(txt('tokenizer.chat_template') ?? ''),
    };
    cache.set(path, { key, info });
    return info;
  } finally {
    await fh.close();
  }
}

// general.file_type → nom de la quantification (énumération llama_ftype de llama.cpp)
const FILE_TYPES: Record<number, string> = {
  0: 'F32', 1: 'F16', 2: 'Q4_0', 3: 'Q4_1', 7: 'Q8_0', 8: 'Q5_0', 9: 'Q5_1', 10: 'Q2_K', 11: 'Q3_K_S', 12: 'Q3_K_M',
  13: 'Q3_K_L', 14: 'Q4_K_S', 15: 'Q4_K_M', 16: 'Q5_K_S', 17: 'Q5_K_M', 18: 'Q6_K', 19: 'IQ2_XXS', 20: 'IQ2_XS',
  21: 'Q2_K_S', 22: 'IQ3_XS', 23: 'IQ3_XXS', 24: 'IQ1_S', 25: 'IQ4_NL', 26: 'IQ3_S', 27: 'IQ3_M', 28: 'IQ2_S',
  29: 'IQ2_M', 30: 'IQ4_XS', 31: 'IQ1_M', 32: 'BF16', 36: 'TQ1_0', 37: 'TQ2_0', 38: 'MXFP4_MOE',
};

/** Quantification : lue dans le nom du fichier s'il en contient une (« UD-IQ2_XS » d'unsloth), sinon dans l'en-tête */
export function quantization(fileName: string, info: GgufInfo): string | null {
  const m = /(?:^|[-_.])((?:UD-)?(?:I?Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32|MXFP4(?:_MOE)?))(?=[-_.]|$)/i.exec(fileName.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, ''));
  if (m) return m[1]!.toUpperCase();
  return info.file_type != null ? FILE_TYPES[info.file_type] ?? `type ${info.file_type}` : null;
}
