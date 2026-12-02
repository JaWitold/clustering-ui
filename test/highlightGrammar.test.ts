import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { strategyLanguageGrammar } from '../src/strategyLanguage/highlightGrammar.ts'

async function tokenizeStrategy(source: string) {
  const shiki = await createHighlighterCore({
    themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
    langs: [strategyLanguageGrammar],
    engine: createJavaScriptRegexEngine({ forgiving: false }),
  })
  return shiki.codeToTokens(source, {
    lang: 'strategy',
    themes: { light: 'github-light', dark: 'github-dark' },
    includeExplanation: true,
  }).tokens
}

const scopesOf = (tokens: Awaited<ReturnType<typeof tokenizeStrategy>>, lineIndex: number, text: string) => {
  const tok = tokens[lineIndex].find((t) => t.content === text)
  assert.ok(tok, `Expected token "${text}" on line ${lineIndex + 1}; got ${tokens[lineIndex].map((t) => JSON.stringify(t.content)).join(', ')}`)
  return tok.explanation?.flatMap((e) => e.scopes.map((s) => s.scopeName)) ?? []
}

test('strategy language grammar compiles strictly and highlights spec tokens', async () => {
  const sample = [
    'version v1',
    '# standalone comment',
    'const fast_cooldown_in_seconds = 600',
    'if competitors_in_reach() >= 5 and not false then',
    '  return fn::standard(hike_cooldown_in_seconds = fast_cooldown_in_seconds)',
    'elseif margin_pct() <= 0.125 then',
    '  return cut::aggressive, hike::conservative',
    'else',
    '  return stay',
    'end',
  ].join('\n')

  const tokens = await tokenizeStrategy(sample)
  assert.ok(scopesOf(tokens, 0, 'version').some((s) => s.startsWith('keyword.control')))
  assert.ok(scopesOf(tokens, 0, 'v1').some((s) => s.startsWith('constant.numeric.version')))
  assert.ok(scopesOf(tokens, 1, '# standalone comment').some((s) => s.startsWith('comment.line')))
  assert.ok(scopesOf(tokens, 2, 'const').some((s) => s.startsWith('keyword.control')))
  assert.ok(scopesOf(tokens, 2, 'fast_cooldown_in_seconds').some((s) => s.startsWith('variable.other.constant')))
  assert.ok(scopesOf(tokens, 2, '600').some((s) => s.startsWith('constant.numeric.integer')))
  assert.ok(scopesOf(tokens, 3, 'competitors_in_reach').some((s) => s.startsWith('entity.name.function')))
  assert.ok(scopesOf(tokens, 3, 'and').some((s) => s.startsWith('keyword.operator.logical')))
  assert.ok(scopesOf(tokens, 3, 'false').some((s) => s.startsWith('constant.language.boolean')))
  assert.ok(scopesOf(tokens, 4, 'fn').some((s) => s.startsWith('keyword.other.namespace')))
  assert.ok(scopesOf(tokens, 4, 'standard').some((s) => s.startsWith('entity.name.function.program')))
  assert.ok(scopesOf(tokens, 4, 'hike_cooldown_in_seconds').some((s) => s.startsWith('variable.parameter')))
  assert.ok(scopesOf(tokens, 5, '0.125').some((s) => s.startsWith('constant.numeric.decimal')))
  assert.ok(scopesOf(tokens, 6, 'cut').some((s) => s.startsWith('keyword.other.namespace')))
  assert.ok(scopesOf(tokens, 6, 'aggressive').some((s) => s.startsWith('entity.name.tag')))
  assert.ok(scopesOf(tokens, 8, 'stay').some((s) => s.startsWith('constant.language.action')))
})

test('strategy language grammar distinguishes v1x/v_1 identifiers and flags lexical errors', async () => {
  const sample = [
    'const v1x = v_1 + v',
    'const BadName = 007 + 12abc + 1.1234567 + let',
    'return stay # inline comment forbidden',
  ].join('\n')

  const tokens = await tokenizeStrategy(sample)
  assert.ok(scopesOf(tokens, 0, 'v1x').some((s) => s.startsWith('variable.other.constant')))
  assert.ok(scopesOf(tokens, 0, 'v_1').some((s) => s.startsWith('variable.other.constant')))
  assert.ok(scopesOf(tokens, 0, 'v').some((s) => s.startsWith('variable.other.constant')))
  assert.ok(scopesOf(tokens, 1, 'BadName').some((s) => s.startsWith('invalid.illegal')))
  assert.ok(scopesOf(tokens, 1, '007').some((s) => s.startsWith('invalid.illegal')))
  assert.ok(scopesOf(tokens, 1, '12abc').some((s) => s.startsWith('invalid.illegal')))
  assert.ok(scopesOf(tokens, 1, '1.1234567').some((s) => s.startsWith('invalid.illegal')))
  assert.ok(scopesOf(tokens, 1, 'let').some((s) => s.startsWith('invalid.illegal')))
  assert.ok(scopesOf(tokens, 2, '# inline comment forbidden').some((s) => s.startsWith('invalid.illegal')))
})
