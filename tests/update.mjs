import { chromium } from 'playwright-core'
import { mkdtemp, cp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// Имитируем только схему данных альфы. Устанавливаем актуальную сборку без изменения файлов.
const root = await mkdtemp(join(tmpdir(), 'json-everywhere-upgrade-'))
const extension = join(root, 'extension')
const profile = join(root, 'profile')
const source = '{"id":9223372036854775807}'
await cp('.output/chrome-mv3', extension, { recursive: true })
const old = {
  manifest_version: 3,
  name: 'JSON Everywhere',
  version: '1.0.0',
  permissions: ['storage', 'contextMenus', 'activeTab', 'scripting', 'clipboardRead'],
  background: { service_worker: 'legacy.js' },
}
await writeFile(join(extension, 'manifest.json'), JSON.stringify(old))
await writeFile(join(extension, 'legacy.js'), 'chrome.runtime.onInstalled.addListener(() => {})')

async function launch() {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
    headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  context.setDefaultTimeout(7500)
  return context
}
async function background(context) {
  return context.serviceWorkers()[0] || context.waitForEvent('serviceworker')
}
let context = await launch()
try {
  const worker = await background(context)
  await worker.evaluate(
    (text) =>
      chrome.storage.local.set({
        'doc:legacy': { id: 'legacy', name: 'legacy.json', text },
        'doc:previous': {
          id: 'previous',
          name: 'v1.4.1.json',
          text,
          revision: 'old-revision',
          temporary: false,
          writer: 'old-window',
        },
      }),
    source,
  )
  await context.close()
  await cp('.output/chrome-mv3', extension, { recursive: true })
  context = await launch()
  const updated =
    context.serviceWorkers().find((w) => w.url().endsWith('/background.js')) ||
    (await context.waitForEvent('serviceworker', (w) => w.url().endsWith('/background.js')))
  assert.notEqual(await updated.evaluate(() => chrome.runtime.getManifest().version), '1.0.0')
  const page = context.pages()[0]
  await page.goto(new URL('/dashboard.html#legacy', updated.url()).href)
  await page.getByText('legacy.json', { exact: true }).first().waitFor()
  assert.equal(await page.locator('.cm-content').innerText(), source)
  await page.getByText('Форматировать', { exact: true }).click()
  await page.waitForTimeout(500)
  const data = await updated.evaluate(
    async () => (await chrome.storage.local.get('doc:legacy'))['doc:legacy'],
  )
  assert(data.revision)
  assert.match(data.text, /9223372036854775807/)
  await page.getByText('v1.4.1.json', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Форматировать', exact: true }).click()
  await page.waitForTimeout(500)
  const previous = await updated.evaluate(
    async () => (await chrome.storage.local.get('doc:previous'))['doc:previous'],
  )
  assert.notEqual(previous.revision, 'old-revision')
  assert.match(previous.text, /9223372036854775807/)
  console.log('OK: 1.0.0 storage fixture → production build')
} finally {
  await context.close()
}
