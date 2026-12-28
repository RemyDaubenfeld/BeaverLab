import { getStrataStatus, requireStrata } from '../../../../services/strata.service';

// État de Strata pendant un redémarrage : { state (docker), ready, model, last_line (logs, secrets masqués) }
export default defineEventHandler(async (event) => getStrataStatus(await requireStrata(getRouterParam(event, 'id'))));
