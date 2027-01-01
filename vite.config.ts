import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createHostRouter } from './host-router.mjs'
import { reconcileStartupDefaultMode } from './backend-mode.mjs'

function sharedHostRouterPlugin(): Plugin {
  let router: ReturnType<typeof createHostRouter> | null = null

  const getRouter = (rootDir: string) => {
    if (!router) {
      router = createHostRouter({ rootDir })
      void reconcileStartupDefaultMode().catch(() => {})
    }
    return router
  }

  const attach = (rootDir: string) => (req: any, res: any, next: any) => {
    const url = (req.url || '').split('?')[0]
    if (!url.startsWith('/api/') && url !== '/opencode-proxy' && !url.startsWith('/opencode-proxy/')) {
      next()
      return
    }
    void getRouter(rootDir)
      .handleRequest(req, res)
      .then((handled: boolean) => {
        if (!handled) next()
      })
      .catch(next)
  }

  return {
    name: 'shared-host-router',
    configureServer(server) {
      server.middlewares.use(attach(server.config.root))
    },
    configurePreviewServer(server) {
      server.middlewares.use(attach(server.config.root))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    sharedHostRouterPlugin(),
  ],
  server: {
    port: Number(process.env.PORT || 5173),
    host: '127.0.0.1',
  },
})
