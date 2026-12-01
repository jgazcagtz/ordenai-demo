import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import type { OutputAsset } from 'rollup'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))

// Local API work must use the real Vercel handlers (for example through
// `vercel dev`). Vite deliberately does not emulate /api routes because doing
// so would create a second, weaker security boundary.
export default defineConfig(() => ({
  define: {
    'import.meta.env.VITE_APP_RELEASE': JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA || process.env.VITE_APP_RELEASE || 'local'),
  },
  plugins: [
    react(),
    {
      name: 'stable-public-menu-styles',
      apply: 'build',
      generateBundle(_options, bundle) {
        const cssAssets: OutputAsset[] = []
        for (const output of Object.values(bundle)) {
          if (output.type === 'asset' && output.fileName.endsWith('.css')) {
            cssAssets.push(output)
          }
        }
        const publicMenuStyles = cssAssets.find((asset) => {
          const source = typeof asset.source === 'string'
            ? asset.source
            : new TextDecoder().decode(asset.source)
          return source.includes('.min-h-screen') &&
            source.includes('--accent-color')
        })
        if (!publicMenuStyles) {
          throw new Error('Could not locate the public menu stylesheet')
        }
        this.emitFile({
          type: 'asset',
          fileName: 'assets/app.css',
          source: publicMenuStyles.source,
        })
      },
    },
  ],
  build: {
    manifest: true,
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        'public-menu': fileURLToPath(
          new URL('./src/publicMenuEntry.tsx', import.meta.url)
        ),
      },
      output: {
        entryFileNames(chunkInfo) {
          return chunkInfo.name === 'public-menu'
            ? 'assets/public-menu.js'
            : 'assets/[name]-[hash].js'
        },
        manualChunks(id) {
          const normalizedId = id.replaceAll('\\', '/')
          if (!normalizedId.includes('/node_modules/')) return undefined
          if (normalizedId.includes('firebase')) return 'vendor-firebase'
          if (normalizedId.includes('framer-motion')) return 'vendor-motion'
          if (normalizedId.includes('lucide-react')) return 'vendor-icons'
          if (
            normalizedId.includes('/node_modules/i18next/') ||
            normalizedId.includes('/node_modules/react-i18next/') ||
            normalizedId.includes('/node_modules/react/') ||
            normalizedId.includes('/node_modules/react-dom/') ||
            normalizedId.includes('/node_modules/react-router/') ||
            normalizedId.includes('/node_modules/react-router-dom/') ||
            normalizedId.includes('/node_modules/use-sync-external-store/')
          ) {
            // Keep React and its i18n bindings in one chunk. Splitting
            // react-i18next from React lets Rollup hoist its CommonJS interop
            // helper into the i18n chunk, creating a production-only circular
            // import where React is undefined during module initialization.
            return 'vendor-react'
          }
          // Let Rollup keep route-only dependencies with their lazy route
          // instead of forcing every anonymous visitor to preload one large
          // catch-all vendor chunk.
          return undefined
        },
      },
    },
  },
  root: projectRoot,
}))
