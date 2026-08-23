import path from 'node:path'
import { crx } from '@crxjs/vite-plugin'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import zip from 'vite-plugin-zip-pack'
import manifest from './manifest.config.ts'
import { name, version } from './package.json'

import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import UnoCSS from 'unocss/vite'

const zipFileName = `crx-${name.replaceAll('/', '-')}-${version}.zip`

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  plugins: [
    UnoCSS({
      mode: 'global',
      content: {
        pipeline: {
          include: [/\.vue$/, /\.vue\?vue/, /\.ts$/, /\.html$/],
        },
      },
    }),
    vue(),
    crx({ manifest }),
    zip({
      outDir: './Out',
      outFileName: zipFileName,
    }),
    AutoImport({}),
    Components({}),
  ],
  server: {
    cors: {
      origin: [/chrome-extension:\/\//],
    },
  },
})
