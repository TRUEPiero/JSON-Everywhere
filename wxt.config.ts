import { defineConfig } from 'wxt'

const icons = Object.fromEntries(
  [16, 24, 32, 48, 64, 96, 128, 256].map((size) => [size, `json-everywhere/${size}.png`]),
)

export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  manifestVersion: 3,
  vite: () => ({
    plugins: [
      {
        name: 'editor-vendor',
        outputOptions(options) {
          // Скрипт страницы собирается одним файлом. Делим только модули интерфейса.
          if (options.format === 'es' && !options.inlineDynamicImports) {
            options.manualChunks = (id) => {
              if (id.includes('/node_modules/@codemirror/') || id.includes('/node_modules/@lezer/'))
                return 'codemirror'
            }
          }
          return options
        },
      },
    ],
    build: { minify: 'esbuild' },
    esbuild: { charset: 'ascii' },
  }),
  manifest: {
    name: 'JSON Everywhere',
    description: 'Просмотр и редактирование JSON в браузере.',
    icons,
    action: { default_title: 'Открыть или закрыть JSON Everywhere', default_icon: icons },
    permissions: ['storage', 'contextMenus', 'clipboardRead', 'scripting', 'activeTab'],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    web_accessible_resources: [
      {
        resources: ['inline.html', 'dashboard.html'],
        matches: ['http://*/*', 'https://*/*'],
      },
    ],
  },
})
