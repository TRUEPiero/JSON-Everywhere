import { parse, stringify, isLosslessNumber, type LosslessNumber } from 'lossless-json'
import { analyze } from '../json'

export type RecordValue = { [name: string]: Value }
export type Value = string | boolean | null | LosslessNumber | Value[] | RecordValue

export function read(text: string): Value {
  const { error, warning } = analyze(text)
  if (error || warning) throw new Error(error || warning)
  return parse(text) as Value
}

export function print(value: unknown, pretty = false) {
  return stringify(value, undefined, pretty ? 2 : undefined) ?? ''
}

export function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !isLosslessNumber(value)
}

export function pointer(parts: (string | number)[]) {
  return parts.map((part) => '/' + String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('')
}

export function pick(root: Value, path: string): Value {
  if (!path) return root
  if (!path.startsWith('/')) throw new Error('Ветка задаётся через JSON Pointer, например /data/users.')
  for (const token of path.slice(1).split('/')) {
    const key = token.replaceAll('~1', '/').replaceAll('~0', '~')
    if (Array.isArray(root) && /^(0|[1-9]\d*)$/.test(key) && Number(key) < root.length)
      root = root[Number(key)]
    else if (record(root) && Object.hasOwn(root, key)) root = root[key]
    else throw new Error('Ветка не найдена: ' + path)
  }
  return root
}

export function kind(value: Value) {
  if (isLosslessNumber(value)) return 'number'
  if (Array.isArray(value)) return 'array'
  if (value === null) return 'null'
  return typeof value === 'string' ? 'string' : typeof value === 'boolean' ? 'boolean' : 'object'
}

export interface Shape {
  types: string[]
  fields: { key: string; optional: boolean; shape: Shape }[]
  items?: Shape
}

export function infer(samples: Value[]): Shape {
  const types = [...new Set(samples.map(kind))].sort()
  const records = samples.filter(record)
  const keys = [...new Set(records.flatMap((row) => Object.keys(row)))]
  const fields = keys.map((key) => {
    const values = records.filter((row) => Object.hasOwn(row, key)).map((row) => row[key])
    return { key, optional: values.length !== records.length, shape: infer(values) }
  })
  const arrays = samples.filter(Array.isArray)
  return { types, fields, items: arrays.length ? infer(arrays.flat()) : undefined }
}

export function schema(shape: Shape): Record<string, unknown> {
  const variants = shape.types.map((type) => {
    if (type === 'array') return { type, items: schema(shape.items!) }
    if (type !== 'object') return { type }
    return {
      type,
      properties: Object.fromEntries(shape.fields.map((f) => [f.key, schema(f.shape)])),
      required: shape.fields
        .filter((f) => !f.optional)
        .map((f) => f.key)
        .sort(),
    }
  })
  return variants.length > 1 ? { anyOf: variants } : (variants[0] ?? {})
}
