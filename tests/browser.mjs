import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { mkdtemp, cp, readFile, writeFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const folder = await mkdtemp(join(tmpdir(), 'json-everywhere-'))
const extension = join(folder, 'extension')
await cp('.output/chrome-mv3', extension, { recursive: true })
const manifestPath = join(extension, 'manifest.json')
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
assert.equal(manifest.version, JSON.parse(await readFile('package.json', 'utf8')).version)
for (const file of [
  'dashboard.html',
  'inline.html',
  'page.js',
  'background.js',
  ...Object.values(manifest.icons),
]) {
  await access(join(extension, file))
}
// The temporary copy has a pre-granted loopback site and a toolbar click hook.
manifest.host_permissions = ['http://127.0.0.1/*']
await writeFile(manifestPath, JSON.stringify(manifest))
const workerFile = join(extension, 'background.js')
const hook =
  'const register = chrome.action.onClicked.addListener.bind(chrome.action.onClicked); chrome.action.onClicked.addListener = cb => {globalThis.clickIcon=cb; register(cb)};\n'
await writeFile(workerFile, hook + (await readFile(workerFile, 'utf8')))
const sample = '{"id":9223372036854775807,"items":[1,2],"token":"secret"}'
const server = createServer((request, response) => {
  if (request.url === '/') {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end('<!doctype html><textarea rows="8" cols="55">' + sample + '</textarea>')
  } else {
    response.setHeader(
      'content-type',
      request.url === '/json' ? 'application/json' : 'application/problem+json',
    )
    response.end(sample)
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const site = 'http://127.0.0.1:' + server.address().port
const errors = []
let context
try {
  context = await chromium.launchPersistentContext(join(folder, 'profile'), {
    executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
    headless: true,
    timeout: 15000,
    args: [
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
      '--enable-unsafe-extension-debugging',
    ],
  })
  context.setDefaultTimeout(5000)
  const page = context.pages()[0]
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text().slice(0, 250))
  })
  if (!context.serviceWorkers().length) {
    await page.waitForTimeout(500)
    if (!context.serviceWorkers().length) {
      const session = await context.newCDPSession(page)
      await session.send('Extensions.loadUnpacked', { path: extension }).catch((e) => console.log(e.message))
    }
  }
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
  const url =
    new URL(worker.url()).origin === 'null'
      ? worker.url().split('/background.js')[0]
      : new URL(worker.url()).origin
  await page.goto(url + '/dashboard.html')
  const button = (where, name) => where.getByRole('button', { name, exact: true }).first()
  const editor = page.locator('.cm-content').first()
  async function enter(text) {
    await editor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(text)
  }
  await enter(sample)
  await page.keyboard.press('Alt+1')
  await editor.waitFor({state:'hidden'})
  await page.keyboard.press('Alt+2')
  await editor.waitFor()
  await page.keyboard.press('Control+Shift+f')
  assert.match(await editor.innerText(),/\n/)
  await page.keyboard.press('Control+Shift+m')
  await page.keyboard.press('Control+Shift+c')
  await page.getByText('Скопировано',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'$')
  for(const key of ['Control+f','Control+h']){
    await page.keyboard.press(key)
    await page.locator('.cm-search').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.cm-search').waitFor({state:'hidden'})
  }
  const [savedFile]=await Promise.all([page.waitForEvent('download'),page.keyboard.press('Control+s')])
  assert.equal(await readFile(await savedFile.path(),'utf8'),sample)
  await button(page,'Дерево и код').click()
  console.log('OK: keyboard shortcuts')
  await page.keyboard.press('Alt+5')
  const tools = page.getByRole('dialog', { name: 'Инструменты JSON' })
  await tools.getByLabel('Второй JSON').fill('{"id":9223372036854775808,"items":[1,2],"token":"other"}')
  await tools.locator('summary').click()
  await tools.getByPlaceholder('requestId, $.data[*].updatedAt').fill('token')
  await button(tools, 'Сравнить').click()
  await tools.getByText('Изменено 1', { exact: true }).waitFor()
  if (process.env.PREVIEW) await page.screenshot({ path: '.output/compare.png' })
  const [patchFile] = await Promise.all([
    page.waitForEvent('download'),
    button(tools, 'Скачать JSON Patch').click(),
  ])
  assert.match(await readFile(await patchFile.path(), 'utf8'), /9223372036854775808/)
  await button(tools, 'Генератор').click()
  for (const language of [
    'Go',
    'PHP DTO',
    'Prisma',
    'Rust',
    'Python Pydantic',
    'C#',
    'Java',
    'Kotlin',
    'GraphQL',
    'SQL CREATE TABLE',
    'OpenAPI Schema',
    'TypeBox',
    'Zod',
    'TypeScript',
  ]) {
    await tools.getByLabel('Формат кода').selectOption(language)
    assert.ok(
      (await tools.getByLabel('Сгенерированный код').inputValue()).toLowerCase().includes('items'),
      language,
    )
  }
  assert.match(await tools.getByLabel('Сгенерированный код').inputValue(), /interface ResponseData/)
  await tools.getByLabel('Формат кода').selectOption('JSON Schema')
  await button(tools, 'Проверить документ').click()
  await button(tools, 'Проверить').click()
  await tools.getByText('Документ соответствует схеме').waitFor()
  await tools.getByLabel('Схема проверки').fill('{"properties":{"items":{"type":"number"}}}')
  await button(tools, 'Проверить').click()
  await tools.locator('.choices button').filter({ hasText: '/items' }).first().click()
  await tools.waitFor({ state: 'hidden' })
  await page.locator('.tree b').filter({ hasText: 'items' }).first().click({ button: 'right' })
  await button(page, 'Создать Zod').click()
  assert.match(await tools.getByLabel('Сгенерированный код').inputValue(), /z.array\(z.number/)
  await button(tools, 'Закрыть инструменты').click()
  console.log('OK: Alt+5, patch, schema, validation jump, branch generation')
  await button(page, 'Инструменты').click()
  await button(tools, 'Конвертер').click()
  const target = tools.getByLabel('Целевой формат')
  const result = tools.getByLabel('Результат преобразования')
  for (const name of [
    'YAML',
    'CSV',
    'Markdown Table',
    'TOML',
    'URL Search Params',
    'JavaScript Object',
    'PHP Array',
    'JSON Lines',
    'Base64',
    'Escaped String',
    'SQL INSERT',
  ]) {
    await target.selectOption(name)
    await button(tools, 'Преобразовать').click()
    assert.ok((await result.inputValue()).length > 0, name)
  }
  for (const name of ['XML', 'HTML Table']) {
    await target.selectOption(name)
    await button(tools, 'Преобразовать').click()
    await button(tools, 'Обратно').click()
    assert.match(await result.inputValue(), /9223372036854775807/)
    await tools.getByLabel('Исходный формат').selectOption('JSON')
    await tools.getByLabel('Текст источника').fill(sample)
  }
  await target.selectOption('Excel')
  await button(tools, 'Преобразовать').click()
  const [workbook] = await Promise.all([
    page.waitForEvent('download'),
    button(tools, 'Скачать результат').click(),
  ])
  await tools.getByLabel('Исходный формат').selectOption('Excel')
  await tools
    .locator('input[type=file]')
    .setInputFiles({
      name: 'data.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await readFile(await workbook.path()),
    })
  await button(tools, 'Открыть в редакторе').waitFor()
  assert.match(await result.inputValue(), /9223372036854775807/)
  await button(tools, 'Закрыть инструменты').click()
  console.log('OK: XML, HTML, Excel export/import')
  await button(page, 'Форматировать').click()
  assert.match(await editor.innerText(), /9223372036854775807/)
  await button(page, '+ Создать').click()
  await page.locator('nav div').first().locator('button').first().click()
  await button(page, 'Отменить').click()
  assert.equal(await editor.innerText(), sample)
  console.log('OK: editor, precision, tabs and undo')
  const geo = '{\n  "geo": {}\n}'
  await enter(geo)
  await button(page, 'Все команды').click()
  assert.equal(await button(page, 'Снять экранирование').count(), 0)
  await page.keyboard.press('Escape')
  await enter('{\n  \\"geo\\": {}\n}')
  await button(page, 'Все команды').click()
  await button(page, 'Снять экранирование').click()
  await button(page.locator('dialog[open]'), 'Применить').click()
  assert.equal(await editor.innerText(), geo)
  await enter(sample)
  console.log('OK: multi-line unescape and disabled inapplicable action')
  await page.keyboard.press('Control+k')
  await button(page.locator('dialog[open]'), 'Сортировать ключи').click()
  await page.keyboard.press('Control+Shift+m')
  assert.equal(await editor.innerText(), sample)
  await enter('{"nested":"{\\"v\\":1}"}')
  await page.locator('.tree b').filter({ hasText: 'nested' }).first().click()
  await button(page, 'Раскрыть JSON').click()
  await button(page.locator('dialog[open]'), 'Отмена').click()
  assert.equal(typeof JSON.parse(await editor.innerText()).nested, 'string')
  await button(page, 'Раскрыть JSON').click()
  await button(page.locator('dialog[open]'), 'Применить').click()
  assert.equal(JSON.parse(await editor.innerText()).nested.v, 1)
  await enter(sample)
  console.log('OK: palette, shortcuts and nested preview')
  await button(page, 'Дерево и код').click()
  await page.getByText('"items"', { exact: true }).first().click({ button: 'right' })
  await page.locator('dialog[open] summary').click()
  assert.equal(await page.locator('dialog[open] details button').count(), 8)
  await page.keyboard.press('Escape')
  await button(page, 'Фильтр').click()
  await page.getByPlaceholder('Поиск по структуре').fill('token')
  await page.getByText('1/1', { exact: true }).waitFor()
  await button(page, 'Фильтр').click()
  await page.locator('.tree b').filter({ hasText: 'token' }).first().dblclick()
  await page.locator('dialog[open] textarea').fill('"updated"')
  await button(page.locator('dialog[open]'), 'Применить').click()
  assert.match(await editor.innerText(), /updated/)
  console.log('OK: tree edit, menu, paths, filter')
  await enter("{name:'Test',}")
  await button(page, 'Исправить JSON').click()
  await page.locator('.added').first().waitFor()
  await button(page.locator('dialog[open]'), 'Применить').click()
  assert.equal(JSON.parse(await editor.innerText()).name, 'Test')
  await button(page, 'Отменить').click()
  assert.equal(await editor.innerText(), "{name:'Test',}")
  console.log('OK: repair preview, apply and undo')
  await enter(sample)
  await page.waitForTimeout(300)
  const second = await context.newPage()
  await second.goto(url + '/dashboard.html')
  await second.locator('.cm-content').waitFor()
  await second.locator('nav div').first().locator('button').first().click()
  const write = (target, value) =>
    target.evaluate((value) => {
      const cm = document.querySelector('.cm-content')
      cm.focus()
      const range = document.createRange()
      range.selectNodeContents(cm)
      window.getSelection().removeAllRanges()
      window.getSelection().addRange(range)
      document.execCommand('insertText', false, value)
    }, value)
  const versions = ['{"version":111}', '{"version":222}']
  await Promise.all([write(page, versions[0]), write(second, versions[1])])
  await page.waitForTimeout(650)
  const stored = await worker.evaluate(async () =>
    Object.values(await chrome.storage.local.get(null)).map((doc) => doc.text),
  )
  for (const version of versions) assert(stored.includes(version), JSON.stringify(stored))
  await second.close()
  await page.bringToFront()
  console.log('OK: concurrent saves')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(sample) })
  await page.getByText('sample.json', { exact: true }).first().waitFor()
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Экспорт').click()])
  assert.equal(await readFile(await download.path(), 'utf8'), sample)
  await button(page, 'Настройки').click()
  await page.getByLabel(/Маскировать/).check()
  await page.keyboard.press('Escape')
  await button(page, 'Копировать всё').click()
  await page.getByText('Скопировано', { exact: true }).waitFor()
  assert.equal(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())).token, '***')
  await button(page, 'Вставить из буфера').click()
  await page.locator('nav').getByText('Буфер обмена').first().waitFor()
  console.log('OK: import, export, clipboard masking')
  await button(page, 'Настройки').click()
  await page.getByLabel('Приватный режим').check()
  await page.keyboard.press('Escape')
  await enter('{"tempOnly":1}')
  await page.waitForTimeout(450)
  const state = await worker.evaluate(async () => [
    await chrome.storage.local.get(null),
    await chrome.storage.session.get(null),
  ])
  assert(!JSON.stringify(state[0]).includes('tempOnly'))
  assert(JSON.stringify(state[1]).includes('tempOnly'))
  console.log('OK: private storage')
  await button(page, 'Инструменты').click()
  await button(tools, 'Конвертер').click()
  await target.selectOption('Шаблон')
  await tools.getByPlaceholder('Название шаблона').fill('PrivateTemplate')
  await tools.getByLabel('Текст шаблона').fill('No. {{/tempOnly}}')
  await button(tools, 'Сохранить').click()
  await tools.getByText('Шаблон сохранён').waitFor()
  await button(tools, 'Преобразовать').click()
  assert.equal(await result.inputValue(), 'No. 1')
  const savedTemplates = await worker.evaluate(async () => [
    await chrome.storage.local.get('exportTemplates'),
    await chrome.storage.session.get('exportTemplates'),
  ])
  assert(!savedTemplates[0].exportTemplates)
  assert(savedTemplates[1].exportTemplates.PrivateTemplate)
  await button(tools, 'Закрыть инструменты').click()
  console.log('OK: private template')
  await page.goto(site)
  await button(page, '{ } JSON').click()
  const modal = page.frameLocator('dialog iframe')
  await modal.locator('select').first().selectOption('pretty')
  await button(modal, 'Применить').click()
  await page.locator('dialog iframe').waitFor({ state: 'detached' })
  assert.match(await page.locator('textarea').inputValue(), /\n  "id": 9223372036854775807/)
  console.log('OK: textarea')
  for (const style of ['escaped', 'compact', 'original']) {
    await page.locator('textarea').fill(sample)
    await button(page, '{ } JSON').click()
    await modal.locator('select').first().selectOption(style)
    await button(modal, 'Применить').click()
    await page.locator('dialog iframe').waitFor({ state: 'detached' })
    assert.equal(
      await page.locator('textarea').inputValue(),
      style === 'escaped' ? JSON.stringify(sample) : sample,
    )
  }
  console.log('OK: four return formats')
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    globalThis.clickIcon(tab)
  })
  const frame = await page.waitForEvent('framenavigated', {
    predicate: (f) => f.url().includes('dashboard.html?panel'),
  })
  await button(frame, 'Настройки').waitFor()
  await button(frame, 'Дерево и код').click()
  await frame.locator('.row.active').getByTitle('Добавить свойство').click()
  await frame.getByPlaceholder('Имя свойства').fill('geo')
  await frame.locator('dialog[open] textarea').fill('{"lat":42}')
  await button(frame.locator('dialog[open]'), 'Применить').click()
  await frame.locator('.tree b').filter({ hasText: 'geo' }).first().waitFor()
  await button(frame, 'Инструменты').click()
  const clip = { x: 800, y: 0, width: 480, height: 720 }
  if (process.env.PREVIEW) await page.screenshot({ path: '.output/comparison.png', clip })
  const original = await frame.getByLabel('Исходный JSON').inputValue()
  await frame.getByLabel('Второй JSON').fill('{"a":1}')
  await frame.getByLabel('Сравнить ветки').check()
  await frame.getByLabel('Вторая ветка').fill('/a')
  await frame.getByText('Поменять местами').click()
  assert.equal(await frame.getByLabel('Второй JSON').inputValue(), original)
  assert.equal(await frame.getByLabel('Первая ветка').inputValue(), '/a')
  await button(frame, 'Генератор').click()
  await frame.getByLabel('Сгенерированный код').waitFor()
  if (process.env.PREVIEW)
    await page.screenshot({ path: '.output/generator.png', clip: { x: 800, y: 0, width: 480, height: 720 } })
  await button(frame, 'Закрыть инструменты').click()
  await button(frame, 'Все команды').click()
  const search = frame.getByPlaceholder('Название команды')
  await search.waitFor()
  if (process.env.PREVIEW) await page.screenshot({ path: '.output/commands.png', clip })
  await search.fill('Alt+5')
  await search.press('ArrowDown')
  await page.keyboard.press('Enter')
  await button(frame, 'Закрыть инструменты').click()
  await frame.locator('.tree b').filter({ hasText: 'geo' }).first().click({ button: 'right' })
  await button(frame, 'Создать Zod').waitFor()
  if (process.env.PREVIEW) await page.screenshot({ path: '.output/actions.png', clip })
  await page.keyboard.press('Escape')
  if (process.env.PREVIEW)
    await page.screenshot({ path: '.output/panel.png', clip: { x: 800, y: 0, width: 480, height: 720 } })
  await button(frame, 'Закрыть панель').click()
  console.log('OK: toolbar panel')
  for (const path of ['/json', '/problem']) {
    await page.goto(site + path)
    await modal.locator('.cm-line').nth(1).waitFor()
    await button(modal, 'Показать оригинал').click()
    assert.equal(await page.locator('pre').first().textContent(), sample)
  }
  console.log('OK: autoformat and original for both MIME types')
  await page.goto(url + '/dashboard.html')
  await button(page, 'Настройки').click()
  await page.getByLabel('Приватный режим').uncheck()
  await page.keyboard.press('Escape')
  await button(page, '+ Создать').click()
  await enter('{"lastEdit":true}')
  await page.close()
  await new Promise((resolve) => setTimeout(resolve, 400))
  const afterClose = await worker.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)))
  assert(afterClose.includes('lastEdit'))
  console.log('OK: last edit before close')
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.log(errors)
  await context?.close()
  server.close()
}
