export function identifier(name: string) {
  const clean = name.replace(/[^a-zA-Z0-9_]/g, '_')
  return /^[a-zA-Z]/.test(clean) ? clean : 'Data' + clean
}

export function capital(name: string) {
  return name[0].toUpperCase() + name.slice(1)
}
