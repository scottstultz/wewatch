import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'

// Vitest strips types without checking them, so nothing else in the suite notices if strictness is
// switched off. TypeScript 6 defaults `strict` to true; declaring it keeps the guarantee from
// resting on a compiler default.

const STRICT_FAMILY = [
  'alwaysStrict',
  'noImplicitAny',
  'noImplicitThis',
  'strictBindCallApply',
  'strictBuiltinIteratorReturn',
  'strictFunctionTypes',
  'strictNullChecks',
  'strictPropertyInitialization',
  'useUnknownInCatchVariables',
]

/** The raw compilerOptions of a tsconfig, which JSON.parse can't read because of its comments. */
function compilerOptions(file: string): Record<string, unknown> {
  const text = readFileSync(resolve(process.cwd(), file), 'utf-8')
  const { config, error } = ts.parseConfigFileTextToJson(file, text)
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  return config.compilerOptions
}

describe('TypeScript strict mode (#424)', () => {
  it.each(['tsconfig.app.json', 'tsconfig.node.json'])('%s declares strict', (file) => {
    expect(compilerOptions(file).strict).toBe(true)
  })

  it('no config opts back out of an individual strict check', () => {
    const optOuts = ['tsconfig.app.json', 'tsconfig.node.json'].flatMap((file) => {
      const options = compilerOptions(file)
      return STRICT_FAMILY.filter((flag) => options[flag] === false).map((flag) => `${file}: ${flag}`)
    })
    expect(optOuts).toEqual([])
  })
})
