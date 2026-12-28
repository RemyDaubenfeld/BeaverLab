import { getCatalog, requireStrata } from '../../../../services/strata.service';

// Catalogue des modèles de Strata (fenêtre « Modèles Strata ») : { catalog | null, running, progress, error,
// image_version, current: { family, model }, installed: [ids] }
export default defineEventHandler(async (event) => getCatalog(await requireStrata(getRouterParam(event, 'id'))));
