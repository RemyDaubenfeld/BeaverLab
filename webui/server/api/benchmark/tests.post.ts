import { createTest, toBankEntry } from '../../services/testsBank.service';

export default defineEventHandler(async (event) => {
  const { category, test } = await readBody(event);

  if (!category || typeof category !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'Paramètre "category" requis' });
  }
  if (!test || typeof test !== 'object' || !test.id || !test.label || !test.prompt) {
    throw createError({ statusCode: 400, statusMessage: 'Paramètres "test.id", "test.label" et "test.prompt" requis' });
  }

  const entry = toBankEntry(test);

  try {
    await createTest(category, entry);
    return { success: true };
  } catch (error) {
    console.error('Erreur lors de la création du test :', error);
    throw createError({ statusCode: 400, statusMessage: error instanceof Error ? error.message : 'Échec de la création du test' });
  }
});
