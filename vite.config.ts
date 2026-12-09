import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fixturesApi } from './fixtures/mockApi.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), ...(process.env.FIXTURES ? [fixturesApi()] : [])],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/v2.0': {
        target: process.env.API_TARGET ?? 'http://localhost:2080',
        changeOrigin: true,
      },
      '/v1.0': {
        target: process.env.V1_API_TARGET ?? 'http://localhost',
        changeOrigin: true,
      },
      '/auth': {
        target: process.env.V1_API_TARGET ?? 'http://localhost',
        changeOrigin: true,
      },
    },
  },
})
