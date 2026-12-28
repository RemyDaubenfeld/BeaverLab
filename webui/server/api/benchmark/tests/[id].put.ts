import { toBankEntry, updateTest } from '../../../services/testsBank.service';

export default defineEventHandler(async (event) => {
  const originalId = getRouterParam(event, 'id');
  const { category, test } = await readBody(event);

  if (!originalId) {
    throw createError({ statusCode: 400, statusMessage: 'Paramètre "id" requis' });
  }
  if (!category || typeof category !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'Paramètre "category" requis' });
  }
  if (!test || typeof test !== 'object' || !test.id || !test.label || !test.prompt) {
    throw createError({ statusCode: 400, statusMessage: 'Paramètres "test.id", "test.label" et "test.prompt" requis' });
  }

  const entry = toBankEntry(test);

  try {
    await updateTest(originalId, category, entry);
    return { success: true };
  } catch (error) {
    console.error('Erreur lors de la modification du test :', error);
    throw createError({ statusCode: 400, statusMessage: error instanceof Error ? error.message : 'Échec de la modification du test' });
  }
});
