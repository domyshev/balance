import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import packageInfo from './package.json' with { type: 'json' }

const productionOrigin = 'https://balance.domyshev.com'
const mockPorts: Record<string, number | undefined> = { 'dev-mock': 5005, 'dev-mock-agent': 5015 }

export default defineConfig(({ mode }) => {
  const mockPort = mockPorts[mode]
  const apiTarget = mode === 'dev-prod'
    ? 'PROD'
    : mockPort ? 'MOCK SERVER' : ''
  const upstream = mode === 'dev-prod'
    ? productionOrigin
    : `http://127.0.0.1:${mockPort ?? 8080}`

  return {
    plugins: [react(), {
      name: 'release-metadata',
      transformIndexHtml(_html, { server }) {
        return [
          { tag: 'meta', attrs: { name: 'build-time', content: new Date().toISOString() }, injectTo: 'head' },
          { tag: 'meta', attrs: { name: 'app-version', content: packageInfo.version }, injectTo: 'head' },
          ...(server && apiTarget ? [{ tag: 'meta', attrs: { name: 'dev-api-target', content: apiTarget } }] : []),
        ]
      },
      configureServer(server) {
        if (mode !== 'dev-prod') return
        server.middlewares.use((request, response, next) => {
          const path = request.url?.split('?')[0] ?? ''
          if (!path.startsWith('/v1/') && !path.startsWith('/health')) return next()
          const origin = request.headers.origin
          const readOnly = request.method === 'GET' || request.method === 'HEAD'
          const expectedOrigin = `http://127.0.0.1:${request.socket.localPort}`
          if (request.headers.host !== new URL(expectedOrigin).host || (origin ? origin !== expectedOrigin : !readOnly)) {
            response.writeHead(403).end()
            return
          }
          next()
        })
      },
    }],
    server: {
      host: '127.0.0.1',
      port: 5000,
      strictPort: true,
      proxy: {
        ...(mockPort ? {
          '^/__mock/login$': {
            target: upstream,
            changeOrigin: true,
            configure(proxy) {
              proxy.on('proxyReq', (outgoing) => {
                outgoing.removeHeader('Cookie')
                outgoing.removeHeader('Authorization')
              })
            },
          },
        } : {}),
        '/v1/': {
          target: upstream,
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (outgoing, incoming) => {
              if (!mockPort && mode !== 'dev-prod') return
              const sessionName = mockPort ? `health_mock_${mockPort}` : '__Host-domyshev_sso'
              const sessionCookie = incoming.headers.cookie?.split(/;\s*/).find((cookie) => cookie.startsWith(`${sessionName}=`))
              if (sessionCookie) outgoing.setHeader('Cookie', sessionCookie)
              else outgoing.removeHeader('Cookie')
              if (mode === 'dev-prod' && incoming.headers.origin) outgoing.setHeader('Origin', productionOrigin)
            })
          },
        },
        '^/health(?:/|\\?|$)': { target: upstream, changeOrigin: true },
      },
    },
    build: {
      chunkSizeWarningLimit: 700,
    },
    test: {
      include: ['src/**/*.test.{ts,tsx}'],
      environment: 'jsdom',
      setupFiles: './src/test/setup.ts',
      css: true,
      restoreMocks: true,
    },
  }
})
