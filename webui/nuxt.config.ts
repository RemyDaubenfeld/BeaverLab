import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'

// https://nuxt.com/docs/api/configuration/nuxt-config
// données dont pdf.js a besoin pour dessiner une page (scans, polices, caractères asiatiques) : servies telles quelles
const pdfjsAssets = ['wasm', 'standard_fonts', 'cmaps'].map((name) => ({
  baseURL: `/pdfjs/${name}`, dir: fileURLToPath(new URL(`./node_modules/pdfjs-dist/${name}`, import.meta.url)), maxAge: 86400
}))

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  css: ['~/assets/css/main.css'],
  // Composants rangés en sous-dossiers par page (benchmark/, chat/, models/, layout/) : le nom d'un composant
  // reste son nom de fichier (<LibrarySearchModal>, pas <ModelsLibrarySearchModal>), les dossiers ne servent qu'à ranger
  components: [{ path: '~/components', pathPrefix: false }],
  app: {
    head: {
      link: [
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap' }
      ]
    }
  },
  nitro: { publicAssets: pdfjsAssets },
  vite: {
    plugins: [tailwindcss()],
    // importées à la demande (utils/chatDocuments.js) : préparées dès le démarrage, sinon le serveur de dev recharge la page
    // au premier PDF ou Word joint, et le message en cours de saisie est perdu
    optimizeDeps: { include: ['pdfjs-dist', 'fflate'] }
  }
})
