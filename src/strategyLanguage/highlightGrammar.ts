import type { LanguageRegistration } from 'shiki/core'

/**
 * TextMate grammar for Strategy Language v1 (spec §2–§3).
 * Used by Shiki's JS regex engine for syntax highlighting canonical program text.
 */
export const strategyLanguageGrammar: LanguageRegistration = {
  name: 'strategy',
  displayName: 'Strategy Language',
  scopeName: 'source.strategy',
  aliases: ['sl', 'strategy-language', 'canonical'],
  patterns: [
    { include: '#comments' },
    { include: '#version-decl' },
    { include: '#const-decl' },
    { include: '#qualified-calls' },
    { include: '#keywords' },
    { include: '#reserved-words' },
    { include: '#booleans' },
    { include: '#version-tokens' },
    { include: '#numbers' },
    { include: '#functions' },
    { include: '#overrides' },
    { include: '#identifiers' },
    { include: '#operators' },
    { include: '#invalid-tokens' },
  ],
  repository: {
    comments: {
      patterns: [
        {
          // §2.2: valid comment occupies its own line (only whitespace before #)
          name: 'comment.line.number-sign.strategy',
          match: '^[ \\t]*(#).*$',
          captures: {
            1: { name: 'punctuation.definition.comment.strategy' },
          },
        },
        {
          // §2.2: inline comment after code on the same line is invalid
          name: 'invalid.illegal.comment.strategy',
          match: '#.*$',
        },
      ],
    },
    'version-decl': {
      match: '(?<![a-z0-9_])(version)\\s+(v[1-9][0-9]*)(?![a-z0-9_])',
      captures: {
        1: { name: 'keyword.control.strategy' },
        2: { name: 'constant.numeric.version.strategy' },
      },
    },
    'const-decl': {
      match: '(?<![a-z0-9_])(const)\\s+([a-z][a-z0-9_]{0,63})(?![a-z0-9_])',
      captures: {
        1: { name: 'keyword.control.strategy' },
        2: { name: 'variable.other.constant.strategy' },
      },
    },
    'qualified-calls': {
      patterns: [
        {
          // §3: fn::program_slug(...)
          match: '(?<![a-z0-9_])(fn)(::)([a-z][a-z0-9_]{0,63})(?![a-z0-9_])',
          captures: {
            1: { name: 'keyword.other.namespace.strategy' },
            2: { name: 'punctuation.accessor.strategy' },
            3: { name: 'entity.name.function.program.strategy' },
          },
        },
        {
          // §3: cut::strategy_name / hike::strategy_name
          match: '(?<![a-z0-9_])(cut|hike)(::)([a-z][a-z0-9_]{0,63})(?![a-z0-9_])',
          captures: {
            1: { name: 'keyword.other.namespace.strategy' },
            2: { name: 'punctuation.accessor.strategy' },
            3: { name: 'entity.name.tag.strategy' },
          },
        },
      ],
    },
    keywords: {
      patterns: [
        {
          name: 'keyword.control.strategy',
          match: '(?<![a-z0-9_])(?:version|const|if|then|elseif|else|end|return)(?![a-z0-9_])',
        },
        {
          name: 'constant.language.action.strategy',
          match: '(?<![a-z0-9_])stay(?![a-z0-9_])',
        },
        {
          name: 'keyword.other.namespace.strategy',
          match: '(?<![a-z0-9_])(?:cut|hike|fn)(?![a-z0-9_])',
        },
        {
          name: 'keyword.operator.logical.strategy',
          match: '(?<![a-z0-9_])(?:and|or|not)(?![a-z0-9_])',
        },
      ],
    },
    'reserved-words': {
      // §2.3: reserved words cannot be used as identifiers or program slugs
      name: 'invalid.illegal.reserved.strategy',
      match: '(?<![a-z0-9_])(?:let|use|import|default|null|paid|do|while|for|function)(?![a-z0-9_])',
    },
    booleans: {
      name: 'constant.language.boolean.strategy',
      match: '(?<![a-z0-9_])(?:true|false)(?![a-z0-9_])',
    },
    'version-tokens': {
      patterns: [
        {
          // §2.6: v0 or leading zeros v01 are invalid version tags
          name: 'invalid.illegal.version.strategy',
          match: '(?<![a-z0-9_])v0[0-9]*(?![a-z0-9_])',
        },
        {
          // §2.6: v1, v2, ... (not v1x / v_1 / v)
          name: 'constant.numeric.version.strategy',
          match: '(?<![a-z0-9_])v[1-9][0-9]*(?![a-z0-9_])',
        },
      ],
    },
    numbers: {
      patterns: [
        {
          // §2.5: letters/underscore right after number (12abc, 3h), leading zeros (007), trailing dot (1.), >6 fraction digits, or multi-dot (1.2.3)
          name: 'invalid.illegal.numeric.strategy',
          match:
            '(?<![a-z0-9_.])(?:(?:0[0-9]+|[0-9]+\\.[0-9]{7,}|[0-9]+\\.[0-9]+\\.[0-9.]*|[0-9]+\\.(?![0-9]))[a-zA-Z0-9_]*|[0-9]+(?:\\.[0-9]+)?[a-zA-Z_][a-zA-Z0-9_]*|\\.[0-9]+)',
        },
        {
          // §2.5: DECIMAL (up to 12 integer digits, 1-6 fractional digits)
          name: 'constant.numeric.decimal.strategy',
          match: '(?<![a-z0-9_.])(?:0|[1-9][0-9]{0,11})\\.[0-9]{1,6}(?![a-zA-Z0-9_.])',
        },
        {
          // §2.5: INT
          name: 'constant.numeric.integer.strategy',
          match: '(?<![a-z0-9_.])(?:0|[1-9][0-9]*)(?![a-zA-Z0-9_.])',
        },
      ],
    },
    functions: {
      // §2.4: system function calls always have parentheses
      match: '(?<![a-z0-9_])([a-z][a-z0-9_]{0,63})(?=\\s*\\()',
      captures: {
        1: { name: 'entity.name.function.strategy' },
      },
    },
    overrides: {
      // §3: override name = expr inside fn::slug(...)
      match: '(?<![a-z0-9_])([a-z][a-z0-9_]{0,63})(?=\\s*=[^=])',
      captures: {
        1: { name: 'variable.parameter.strategy' },
      },
    },
    identifiers: {
      patterns: [
        {
          // §2.4: uppercase letters outside comments are lexical errors
          name: 'invalid.illegal.uppercase.strategy',
          match: '(?<![a-z0-9_])[A-Za-z_]*[A-Z][A-Za-z0-9_]*',
        },
        {
          // §2.4: constant references (no parentheses)
          name: 'variable.other.constant.strategy',
          match: '(?<![a-z0-9_])[a-z][a-z0-9_]{0,63}(?![a-z0-9_])',
        },
      ],
    },
    operators: {
      patterns: [
        {
          name: 'keyword.operator.comparison.strategy',
          match: '==|!=|<=|>=|<|>',
        },
        {
          name: 'keyword.operator.assignment.strategy',
          match: '=',
        },
        {
          name: 'keyword.operator.arithmetic.strategy',
          match: '[+\\-*/]',
        },
        {
          name: 'punctuation.accessor.strategy',
          match: '::',
        },
        {
          name: 'punctuation.strategy',
          match: '[(),]',
        },
      ],
    },
    'invalid-tokens': {
      // §2.7: standalone !, standalone :, or string quotes "
      name: 'invalid.illegal.token.strategy',
      match: '!|:|"',
    },
  },
}
