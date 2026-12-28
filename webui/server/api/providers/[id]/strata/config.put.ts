import { requireStrata, updateStrataEnv } from '../../../../services/strata.service';

// Modifie strata.env : PUT { changes: { CONTEXT: "16384", KV: null } } (null = ligne retirée). Effectif après « Appliquer ».
export default defineEventHandler(async (event) => {
  const provider = await requireStrata(getRouterParam(event, 'id'));
  const { changes } = await readBody(event);
  if (!changes || typeof changes !== 'object') throw createError({ statusCode: 400, statusMessage: 'Paramètre « changes » requis' });
  await updateStrataEnv(provider, changes);
  return { ok: true };
});
