import { getStrataConfig, requireStrata } from '../../../../services/strata.service';

// Réglages de Strata (onglet du fournisseur) : strata.env, conteneur en service, preset « docker » (valeurs utilisées)
export default defineEventHandler(async (event) => getStrataConfig(await requireStrata(getRouterParam(event, 'id'))));
