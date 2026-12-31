# Syntax-CC Grammar Support

VS Code support for **Syntax / syntax-cc** grammars (`.sy` files):
syntax coloring with embedded Rust, snippets, and `%`-directive completion.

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

- `syntax-cc.validation.enabled` (default `false`) — yash-derived
  diagnostics, off until the parser is adapted to `.sy` shapes (Step 3).
- `syntax-cc.experimental.enabled` (default `false`) — hover, definition,
  references, rename, semantic tokens, likewise pending Step 3.

## Development

```bash
npm install
npm run compile
```
Then press F5 (Extension Development Host) and open a file from
`test-fixtures/` (`syntax-cc.sy`, `expression.sy`,
`error-regex-lexer.sy`).

Publishing needs a Marketplace publisher id; `publisher` in
package.json is a placeholder (`jaimegarza`).

## Credits

Forked from [yash](https://github.com/babyraging/yash) by daohong and
emilio, MIT licensed — see LICENSE. The lex/flex half was removed;
the yacc parser/services remain as the base for Step 3 symbol support.
