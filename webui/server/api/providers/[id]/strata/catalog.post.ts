import { requireStrata, startCatalog } from '../../../../services/strata.service';

// (Re)calcule le catalogue en arrière-plan (~1 min) ; suivre l'avancement par GET
export default defineEventHandler(async (event) => {
  startCatalog(await requireStrata(getRouterParam(event, 'id')));
  return { ok: true };
});
