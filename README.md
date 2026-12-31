# Syntax-CC Grammar Support

VS Code support for **Syntax / syntax-cc** grammars (`.sy` files):
syntax coloring with embedded Rust, snippets, symbol completion,
hover, go-to-definition, references, rename, semantic tokens,
and validation diagnostics.

Covered constructs include the full Syntax directive set
(`%token %term %left %right %nonassoc %binary %prec %start %type %symbol
%declare %union %stack %class %struct %name %error %lexer %group`),
`%{ %}` prologues, `{ }` and `= action;` embedded Rust, `$` references
(`$$`, `$n`, `$TOKEN`, `$TOKEN[1]`, `$+`, `$<>$`, `$<type>$`),
literal terminals (`'+'`), display/error-message names
(`%name Expr : "an expression";`, `%token MARK : "'%%'"`),
error-recovery tokens (`%error ';'`), regex tokens
(`%token IDENT /_?[A-Za-z][A-Za-z0-9-]*/ { return $t; }`),
and hand-written lexers (`%lexer = { ... }`, token lexer code).

## Settings

- `syntax-cc.validation.enabled` (default `true`) — diagnostics for
  duplicate token declarations, unknown production symbols, and
  unknown `<type>` tags. Literal terminals, regex tokens,
  `%error`/`%name`/`%lexer`, and token lexer code do not false-positive.

## Development

```bash
npm install
npm run compile
npm test
```
Then press F5 (Extension Development Host) and open a file from
`test-fixtures/` (`syntax-cc.sy`, `expression.sy`,
`error-regex-lexer.sy`).

Publishing needs a Marketplace publisher id; `publisher` in
package.json is a placeholder (`jaimegarza`).

## Credits

Forked from [yash](https://github.com/babyraging/yash) by daohong and
emilio, MIT licensed — see LICENSE. The lex/flex half was removed;
the parser/services were adapted to `.sy` shapes in Step 3
(`src/languages/parser/syParser.ts`).
