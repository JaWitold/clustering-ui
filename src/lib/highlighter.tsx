import * as React from "react"
import {
  createHighlighterCore,
  type GrammarState,
  type HighlighterCore,
} from "shiki/core"
import { createJavaScriptRegexEngine } from "shiki/engine/javascript"
import { strategyLanguageGrammar } from "@/strategyLanguage/highlightGrammar"

// Only Strategy Language v1 (canonical DSL) and JSON (AST / Run Summary) are needed.
const languages = {
  json: () => import("shiki/langs/json.mjs"),
  strategy: () => Promise.resolve({ default: [strategyLanguageGrammar] }),
}

const aliases: Record<string, keyof typeof languages> = {
  canonical: "strategy",
  sl: "strategy",
  "strategy-language": "strategy",
}

// Map Shiki's github-dark / github-light hex tokens onto the app's slate/violet/amber/sky/emerald palette.
const DARK_REPLACEMENTS: Record<string, string> = {
  "#f97583": "#c084fc", // keywords / control flow / operators (soft violet)
  "#ff7b72": "#c084fc",
  "#b392f0": "#38bdf8", // functions / called programs (sky)
  "#d2a8ff": "#38bdf8",
  "#79b8ff": "#fbbf24", // numbers / constants / JSON keys (amber)
  "#79c0ff": "#fbbf24",
  "#85e89d": "#34d399", // strategy targets (emerald)
  "#9ecbff": "#34d399", // strings (emerald)
  "#a5d6ff": "#34d399",
  "#ffab70": "#cbd5e1", // named parameters (slate-300)
  "#e1e4e8": "#e2e8f0", // identifiers / punctuation (slate-200)
  "#7ee787": "#e2e8f0",
  "#6a737d": "#64748b", // comments (slate-500)
  "#8b949e": "#64748b",
  "#fdaeb7": "#fb7185", // lexical errors (rose)
}

const LIGHT_REPLACEMENTS: Record<string, string> = {
  "#d73a49": "#7e22ce", // keywords / control flow / operators (deep purple)
  "#cf222e": "#7e22ce",
  "#6f42c1": "#0369a1", // functions / called programs (deep sky)
  "#8250df": "#0369a1",
  "#005cc5": "#b45309", // numbers / constants / JSON keys (amber-700)
  "#0550ae": "#b45309",
  "#22863a": "#047857", // strategy targets (emerald-700)
  "#032f62": "#047857", // strings (emerald-700)
  "#0a3069": "#047857",
  "#e36209": "#334155", // named parameters (slate-700)
  "#24292e": "#0f172a", // identifiers / punctuation (slate-900)
  "#24292f": "#0f172a",
  "#6a737d": "#64748b", // comments (slate-500)
  "#57606a": "#64748b",
  "#b31d28": "#e11d48", // lexical errors (rose-600)
}

let highlighter: Promise<HighlighterCore> | undefined

function getHighlighter() {
  highlighter ??= createHighlighterCore({
    themes: [
      import("shiki/themes/github-light.mjs"),
      import("shiki/themes/github-dark.mjs"),
    ],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  })

  return highlighter
}

function getLanguage(language: string) {
  const name = language.toLowerCase()

  if (name === "ansi") {
    return name
  }

  if (name in languages) {
    return name as keyof typeof languages
  }

  return aliases[name] ?? null
}

// Loads a language and returns a highlighter for it, or null for a language
// that is not listed.
export async function loadHighlighter(language: string) {
  const lang = getLanguage(language)

  if (!lang) {
    return null
  }

  const shiki = await getHighlighter()

  if (lang !== "ansi" && !shiki.getLoadedLanguages().includes(lang)) {
    await shiki.loadLanguage(languages[lang])
  }

  return {
    // Returns one React node per line, and the grammar state after the last
    // line. Pass that state back to continue where the code left off.
    highlight(code: string, state?: GrammarState) {
      const tokenize = (text: string) =>
        shiki.codeToTokens(text, {
          lang,
          themes: { light: "github-light", dark: "github-dark" },
          colorReplacements: {
            "github-light": LIGHT_REPLACEMENTS,
            "github-dark": DARK_REPLACEMENTS,
          },
          defaultColor: false,
          grammarState: state,
        }).tokens

      // ANSI has no grammar state, so each line is tokenized on its own and
      // gets the same colors whether it arrives in one piece or streams.
      const tokens =
        lang === "ansi"
          ? code.split("\n").flatMap((line) => tokenize(line))
          : tokenize(code)

      return {
        lines: tokens.map((line) =>
          line.map((token, index) => (
            <span
              key={index}
              style={token.htmlStyle as React.CSSProperties}
              className="text-(--shiki-light) dark:text-(--shiki-dark)"
            >
              {token.content}
            </span>
          ))
        ),
        state: shiki.getLastGrammarState(tokens),
      }
    },
  }
}

// Returns one React node per line, or null for a language that is not listed.
export async function highlightCode(code: string, language: string) {
  const highlighter = await loadHighlighter(language)

  return highlighter ? highlighter.highlight(code).lines : null
}
