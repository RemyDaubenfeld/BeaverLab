import { searchConversations } from '../../services/chat.service';

// Recherche dans les conversations enregistrées : GET ?q=… → [{ id, count, message, before, match, after }]
export default defineEventHandler((event) => searchConversations(String(getQuery(event).q ?? '')));
