// Parser tests: run with `npm test` (compiles first, then node --test).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('../out/languages/parser/syParser');

const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'test-fixtures', name), 'utf8');

test('syntax-cc.sy: tokens, types, nonterminals, no problems', () => {
    const doc = parse(fixture('syntax-cc.sy'));
    assert.ok(doc.tokens['TOKEN'], 'TOKEN token');
    assert.strictEqual(doc.tokens['TOKEN'].type, 'id');
    assert.strictEqual(doc.tokens['TOKEN'].displayName, 'token');
    assert.ok(doc.tokens["';'"], "literal ';' token");
    assert.ok(doc.types['id'] && doc.types['value'] && doc.types['ids'], 'declare+struct types');
    assert.ok(doc.symbols['Descriptor'] && doc.symbols['Declaration'], 'nonterminals');
    assert.strictEqual(doc.symbols['Number'].type, 'value');
    assert.strictEqual(doc.symbols['Descriptor'].displayName, 'syntax grammar');
    assert.deepStrictEqual(doc.problems.map(p => p.message), []);
});

test('expression.sy: precedence, lexer code, group, prec, dollar refs', () => {
    const doc = parse(fixture('expression.sy'));
    assert.strictEqual(doc.tokens['TOK_AND'].value, '256');
    assert.strictEqual(doc.tokens['TOK_NUMBER'].type, 'number');
    assert.ok(doc.types['number'], 'class field type');
    assert.ok(doc.groups['OPS'], 'group OPS');
    assert.ok(doc.tokens['TOK_UMINUS'].references.length >= 2, '%prec reference');
    assert.ok(doc.tokens["'+'"].references.length >= 3, "literal '+' refs incl group+rule");
    assert.ok(doc.symbols['Expression'].references.length >= 5, 'Expression refs');
    assert.deepStrictEqual(doc.problems.map(p => p.message), []);
});

test('error-regex-lexer.sy: %error, %name, regex tokens, %lexer', () => {
    const doc = parse(fixture('error-regex-lexer.sy'));
    assert.ok(doc.tokens['IDENT'] && doc.tokens['NUMBER'] && doc.tokens['CLASS'], 'regex tokens');
    assert.ok(doc.tokens['k'], '%error token');
    assert.ok(doc.tokens["';'"], '%error literal');
    assert.strictEqual(doc.symbols['Expr'].displayName, 'an expression');
    assert.ok(doc.tokens['IDENT'].references.length >= 2, '$IDENT[1] reference');
    assert.deepStrictEqual(doc.problems.map(p => p.message), []);
});

test('duplicate token and unknown symbol are reported, literals are not', () => {
    const doc = parse('%token A\n%token A\n%%\nS : A B missing ;\n%%\n');
    const msgs = doc.problems.map(p => p.message);
    assert.ok(msgs.some(m => m.includes('already declared')), msgs.join(';'));
    assert.ok(msgs.some(m => m.includes('missing')), msgs.join(';'));
    const ok = parse("%%\nS : '+' error ;\n%%\n");
    assert.deepStrictEqual(ok.problems, []);
});

test('unknown type warns only when types are declared', () => {
    const doc = parse('%declare <id>\n%token <nope> A\n%%\nS : A ;\n%%\n');
    assert.ok(doc.problems.some(p => p.message.includes('<nope>')));
    const bare = parse('%token <whatever> A\n%%\nS : A ;\n%%\n');
    assert.deepStrictEqual(bare.problems, []);
});

test('semantic tokens are sorted and non-overlapping', () => {
    const text = fixture('expression.sy');
    const doc = parse(text);
    const lines = text.split('\n');
    const getPos = offset => {
        let line = 0, rest = offset;
        while (rest > lines[line].length) { rest -= lines[line].length + 1; line++; }
        return { line, character: rest };
    };
    const toks = doc.getSemanticTokens(getPos);
    assert.ok(toks.length > 10);
    for (let i = 1; i < toks.length; i++) {
        const a = toks[i - 1], b = toks[i];
        assert.ok(a.start.line < b.start.line ||
            (a.start.line === b.start.line && a.start.character + a.length <= b.start.character),
            'sorted non-overlapping');
    }
});
