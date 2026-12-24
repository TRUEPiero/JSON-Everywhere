import Papa from 'papaparse'
import { print, record, type RecordValue, type Value } from './data'

export function table(value: Value) {
  const list = Array.isArray(value) ? value : [value]
  if (!list.length) throw new Error('Нет строк для экспорта.')
  const rows: RecordValue[] = list.map((item) => (record(item) ? item : { value: item }))
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  if (!headers.length) throw new Error('Нет столбцов для экспорта.')
  const cells = rows.map((row) =>
    headers.map((key) => {
      if (!Object.hasOwn(row, key)) return ''
      const v = row[key]
      return typeof v === 'string' ? v : print(v)
    }),
  )
  return { headers, rows, cells }
}

export function fromRows(data: unknown[][]) {
  const [first, ...rest] = data
  if (!first?.length) throw new Error('Не найдена строка заголовков.')
  const keys = first.map((v) => String(v ?? ''))
  if (new Set(keys).size !== keys.length || keys.includes(''))
    throw new Error('Нужны уникальные непустые имена столбцов.')
  return rest.map((row, i) => {
    if (row.length > keys.length) throw new Error('Лишняя ячейка в строке ' + (i + 2))
    return Object.fromEntries(keys.map((key, j) => [key, row[j] ?? '']))
  })
}

export function parseCsv(text: string) {
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: true })
  const problem = parsed.errors.find((e) => e.code !== 'UndetectableDelimiter')
  if (problem) throw new Error(problem.message)
  return fromRows(parsed.data)
}

export function parseMarkdown(text: string) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) =>
          cell
            .trim()
            .replaceAll('<br>', '\n')
            .replaceAll('&#124;', '|')
            .replaceAll('&lt;', '<')
            .replaceAll('&amp;', '&'),
        ),
    )
  if (!lines[1]?.every((s) => /^:?-+:?$/.test(s))) throw new Error('Не найден разделитель Markdown.')
  lines.splice(1, 1)
  return fromRows(lines)
}

export function html(s: string) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function exportTable(value: Value, format: string, name: string) {
  const { headers, rows, cells } = table(value)
  if (format === 'CSV') return Papa.unparse([headers, ...cells], { escapeFormulae: true })
  if (format === 'Markdown Table') {
    const line = (row: string[]) =>
      '| ' +
      row
        .map((s) =>
          s
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('|', '&#124;')
            .replaceAll('\n', '<br>'),
        )
        .join(' | ') +
      ' |'
    return [headers, headers.map(() => '---'), ...cells].map(line).join('\n')
  }
  if (format === 'HTML Table') {
    const line = (row: string[], tag: string) =>
      '  <tr>' + row.map((s) => '<' + tag + '>' + html(s) + '</' + tag + '>').join('') + '</tr>'
    return ['<table>', line(headers, 'th'), ...cells.map((row) => line(row, 'td')), '</table>'].join('\n')
  }
  const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"'
  function sql(v: Value | undefined) {
    if (v == null) return 'NULL'
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
    if (typeof v !== 'string' && !record(v) && !Array.isArray(v)) return print(v)
    return "'" + (typeof v === 'string' ? v : print(v)).replaceAll("'", "''") + "'"
  }
  const records = rows.map(
    (row) => '  (' + headers.map((k) => sql(Object.hasOwn(row, k) ? row[k] : undefined)).join(', ') + ')',
  )
  return (
    'INSERT INTO ' +
    quote(name || 'items') +
    ' (' +
    headers.map(quote).join(', ') +
    ') VALUES\n' +
    records.join(',\n') +
    ';'
  )
}

export async function excel(value: Value) {
  const { default: write } = await import('write-excel-file/browser')
  const { headers, cells } = table(value)
  return write([headers, ...cells].map((row) => row.map((value) => ({ value, type: String })))).toBlob()
}

export async function readExcel(file: File) {
  const { readSheet } = await import('read-excel-file/browser')
  return print(fromRows(await readSheet(file, { parseNumber: (s) => s, trim: false })), true)
}
