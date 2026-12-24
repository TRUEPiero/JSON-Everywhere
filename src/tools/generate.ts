import { infer, schema, type Shape, type Value } from './data'
import { nativeModels } from './models'
import { capital, identifier } from './names'

export const generators = [
  'TypeScript',
  'Zod',
  'TypeBox',
  'JSON Schema',
  'OpenAPI Schema',
  'Prisma',
  'PHP DTO',
  'Go',
  'Python Pydantic',
  'C#',
  'Java',
  'Kotlin',
  'Rust',
  'GraphQL',
  'SQL CREATE TABLE',
] as const
export type Generator = (typeof generators)[number]
export const codeExtensions: Record<Generator, string> = {
  TypeScript: 'ts',
  Zod: 'ts',
  TypeBox: 'ts',
  'JSON Schema': 'json',
  'OpenAPI Schema': 'json',
  Prisma: 'prisma',
  'PHP DTO': 'php',
  Go: 'go',
  'Python Pydantic': 'py',
  'C#': 'cs',
  Java: 'java',
  Kotlin: 'kt',
  Rust: 'rs',
  GraphQL: 'graphql',
  'SQL CREATE TABLE': 'sql',
}

function runtimeSchema(shape: Shape, zod: boolean): string {
  const api = zod ? 'z.' : 'Type.'
  const call = (name: string, body = '') => api + (zod ? name : capital(name)) + '(' + body + ')'
  const variants = shape.types.map((type) => {
    if (type === 'array') return call('array', runtimeSchema(shape.items!, zod))
    if (type !== 'object') return call(type)
    const fields = shape.fields.map((field) => {
      let value = runtimeSchema(field.shape, zod)
      if (field.optional) value = zod ? value + '.optional()' : call('optional', value)
      return '  [' + JSON.stringify(field.key) + ']: ' + value.replaceAll('\n', '\n  ')
    })
    return call('object', '{\n' + fields.join(',\n') + '\n}')
  })
  if (!variants.length) return call('unknown')
  return variants.length === 1 ? variants[0] : call('union', '[' + variants.join(', ') + ']')
}

function typescript(shape: Shape, name: string) {
  const blocks: string[] = []
  const used = new Set<string>()
  function typeFor(value: Shape, hint: string): string {
    const types = value.types.map((type) => {
      if (type === 'array') return 'Array<' + typeFor(value.items!, hint + 'Item') + '>'
      if (type !== 'object') return type
      let title = hint
      for (let i = 2; used.has(title); i++) title = hint + i
      used.add(title)
      const fields = value.fields.map((f) => {
        const key = /^[a-zA-Z_$][\w$]*$/.test(f.key) ? f.key : JSON.stringify(f.key)
        return (
          '  ' + key + (f.optional ? '?' : '') + ': ' + typeFor(f.shape, title + capital(identifier(f.key)))
        )
      })
      blocks.push('export interface ' + title + ' {\n' + fields.join('\n') + '\n}')
      return title
    })
    return types.join(' | ') || 'unknown'
  }
  const type = typeFor(shape, name)
  if (type !== name) blocks.push('export type ' + name + ' = ' + type)
  return blocks.reverse().join('\n\n')
}

export function generate(value: Value, format: Generator, requested = 'ResponseData') {
  const shape = infer([value])
  const name = capital(identifier(requested.trim() || 'ResponseData'))
  switch (format) {
    case 'JSON Schema':
      return JSON.stringify(
        { $schema: 'https://json-schema.org/draft/2020-12/schema', title: name, ...schema(shape) },
        null,
        2,
      )
    case 'OpenAPI Schema':
      return JSON.stringify({ components: { schemas: { [name]: schema(shape) } } }, null, 2)
    case 'TypeScript':
      return typescript(shape, name)
    case 'Zod':
      return (
        "import { z } from 'zod'\n\nexport const " +
        name +
        'Schema = ' +
        runtimeSchema(shape, true) +
        '\nexport type ' +
        name +
        ' = z.infer<typeof ' +
        name +
        'Schema>'
      )
    case 'TypeBox':
      return (
        "import { Type, type Static } from '@sinclair/typebox'\n\nexport const " +
        name +
        'Schema = ' +
        runtimeSchema(shape, false) +
        '\nexport type ' +
        name +
        ' = Static<typeof ' +
        name +
        'Schema>'
      )
    default:
      return nativeModels(shape, format, name)
  }
}
