// Tolerant parser for Syntax / syntax-cc (.sy) grammars.
//
// Adapted for Step 3 from yash's yacc parser (MIT, see LICENSE): the
// document/symbol interfaces keep yash's shape so the language services
// carry over, but the parsing itself is a .sy-aware scanner that
// understands Syntax declarations:
//
//   %token/%term/%left/%right/%binary/%nonassoc (also %< %> %2)
//       entries: [<type>] NAME|literal [number] [: "display"]
//                [[mode]] [= lexer-code | /regex/ [{ code }] | { code }]
//   %type/%symbol <type> Name ...     %declare <type>
//   %struct/%union/%class/%stack { fields }   (fields are types)
//   %start Name   %error Name|literal   %name Name : "display"
//   %group Name : "display" member, member, ... ;
//   %lexer [[mode]] [=] code
//   productions: LHS : item ... [%prec X] [= action; | { action }]
//                | ... ;
//   $Name / $Name[n] references inside actions and lexer code.
//
// The parser never throws on malformed input and only reports problems
// it is sure about (duplicate token definition, unknown production
// symbol, unknown <type>), so validation can stay on by default.

import { ProblemType, Problem, ProblemRelated } from '../common';
import { SemanticTokenData, SemanticTokenModifier, SemanticTokenType } from '../semanticTokens';

export const predefined: { [name: string]: string } = {};
predefined['error'] = 'Predefined syntax error token.';

export type SymbolKind = 'token' | 'nonterminal' | 'type' | 'group';

export interface ISymbol {
    terminal: boolean;
    offset: number;
    length: number;
    end: number;
    name: string;
    type: string;
    used: boolean;
    definition: [number, number];
    references: [number, number][];
    kind: SymbolKind;
    detail: string;
    displayName?: string;
    value?: string;
    alias?: ISymbol;
}

export interface INamedReference {
    name: string;
    offset: number;
    length: number;
    end: number;
    symbol?: string;
}

export interface YACCDocument {
    readonly embedded: Node[];
    readonly nodes: Node[];
    readonly types: { [name: string]: ISymbol };
    readonly tokens: { [name: string]: ISymbol };
    readonly aliases: { [name: string]: ISymbol };
    readonly symbols: { [name: string]: ISymbol };
    readonly groups: { [name: string]: ISymbol };
    readonly components: ISymbol[];
    readonly namedReferences: { [name: string]: INamedReference };
    readonly rulesRange: [number, number];
    readonly problems: Problem[];
    readonly defines: { [name: string]: ISymbol };
    getNodeByOffset(offset: number): Node | undefined;
    getEmbeddedNode(offset: number): Node | undefined;
    getSemanticTokens(getPos: (offset: number) => { line: number; character: number }): SemanticTokenData[];
    findSymbol(name: string): ISymbol | undefined;
}

export enum NodeType {
    Token,
    Type,
    Precedence,
    Rule,
    Define,
    Embedded,
    Directive
}

export interface Node {
    nodeType: NodeType;
    offset: number;
    length: number;
    end: number;
    name?: string;
    typeOffset?: number;
    typeEnd?: number;
    actions?: string[];
}

export function parse(text: string): YACCDocument {
    const types: { [name: string]: ISymbol } = {};
    const tokens: { [name: string]: ISymbol } = {};
    const aliases: { [name: string]: ISymbol } = {};
    const symbols: { [name: string]: ISymbol } = {};
    const groups: { [name: string]: ISymbol } = {};
    const components: ISymbol[] = [];
    const nodes: Node[] = [];
    const embedded: Node[] = [];
    const problems: Problem[] = [];
    const rulesRange: [number, number] = [text.length, text.length];

    const pendingRefs: { name: string; offset: number; end: number; dollar: boolean }[] = [];
    const pendingTypeRefs: { name: string; offset: number; end: number }[] = [];
    const pendingNames: { name: string; display: string }[] = [];

    let pos = 0;
    const len = text.length;

    function addProblem(message: string, offset: number, end: number, severity: ProblemType, related?: ProblemRelated) {
        problems.push({ offset, end, message, type: severity, related });
    }

    function makeSymbol(kind: SymbolKind, offset: number, end: number, name: string, type: string, detail: string): ISymbol {
        return {
            terminal: kind === 'token', offset, length: end - offset, end, name, type,
            used: false, definition: [offset, end], references: [[offset, end]],
            kind, detail
        };
    }

    function defineToken(offset: number, end: number, name: string, type: string, detail: string, value?: string): ISymbol {
        const old = tokens[name];
        if (old) {
            if (detail.startsWith('%token') || detail.startsWith('%term')) {
                addProblem(`Token ${name} was already declared.`, offset, end, ProblemType.Error, {
                    offset: old.offset, end: old.end, message: 'Was declared here.'
                });
            }
            old.references.push([offset, end]);
            if (type && !old.type) { old.type = type; }
            return old;
        }
        const sym = makeSymbol('token', offset, end, name, type, detail);
        sym.value = value;
        tokens[name] = sym;
        if (name.startsWith("'") || name.startsWith('"')) { aliases[name] = sym; }
        return sym;
    }

    function defineType(offset: number, end: number, name: string, detail: string): ISymbol {
        const old = types[name];
        if (old) { old.references.push([offset, end]); return old; }
        const sym = makeSymbol('type', offset, end, name, '', detail);
        types[name] = sym;
        return sym;
    }

    function skipWsComments(): void {
        for (;;) {
            while (pos < len && /\s/.test(text[pos])) { pos++; }
            if (text.startsWith('//', pos)) {
                while (pos < len && text[pos] !== '\n') { pos++; }
            } else if (text.startsWith('/*', pos)) {
                const close = text.indexOf('*/', pos + 2);
                pos = close === -1 ? len : close + 2;
            } else { return; }
        }
    }

    function peekWord(): string {
        const m = /^[A-Za-z_][\w-]*/.exec(text.substring(pos));
        return m ? m[0] : '';
    }

    function readWord(): { name: string; offset: number; end: number } | undefined {
        skipWsComments();
        const offset = pos;
        const name = peekWord();
        if (!name) { return undefined; }
        pos += name.length;
        return { name, offset, end: pos };
    }

    function readLiteral(): { name: string; offset: number; end: number } | undefined {
        skipWsComments();
        const offset = pos;
        const q = text[pos];
        if (q !== "'" && q !== '"') { return undefined; }
        pos++;
        while (pos < len && text[pos] !== q && text[pos] !== '\n') {
            if (text[pos] === '\\') { pos++; }
            pos++;
        }
        if (text[pos] === q) { pos++; }
        return { name: text.substring(offset, pos), offset, end: pos };
    }

    function readNumber(): string | undefined {
        skipWsComments();
        const m = /^\d+/.exec(text.substring(pos));
        if (!m) { return undefined; }
        pos += m[0].length;
        return m[0];
    }

    function skipQuoted(): void {
        const q = text[pos];
        if (q === "'") {
            const m = /^'(\\.|[^'\\\n])'/.exec(text.substring(pos));
            if (!m) { pos++; return; }
            pos += m[0].length;
            return;
        }
        pos++;
        while (pos < len && text[pos] !== q && text[pos] !== '\n') {
            if (text[pos] === '\\') { pos++; }
            pos++;
        }
        if (pos < len && text[pos] === q) { pos++; }
    }

    function collectDollarRefs(start: number, end: number): void {
        const code = text.substring(start, end);
        const re = /\$([A-Za-z_]\w*)(\[\d+\])?/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(code)) !== null) {
            pendingRefs.push({
                name: m[1], offset: start + m.index + 1,
                end: start + m.index + 1 + m[1].length, dollar: true
            });
        }
    }

    function readBracedCode(): [number, number] {
        const start = pos;
        let depth = 0;
        while (pos < len) {
            const ch = text[pos];
            if (ch === '{') { depth++; pos++; }
            else if (ch === '}') { depth--; pos++; if (depth === 0) { break; } }
            else if (ch === '"' || ch === "'") { skipQuoted(); }
            else if (text.startsWith('//', pos)) { while (pos < len && text[pos] !== '\n') { pos++; } }
            else if (text.startsWith('/*', pos)) {
                const close = text.indexOf('*/', pos + 2);
                pos = close === -1 ? len : close + 2;
            } else { pos++; }
        }
        embedded.push({ nodeType: NodeType.Embedded, offset: start, length: pos - start, end: pos });
        collectDollarRefs(start, pos);
        return [start, pos];
    }

    // A ';' on the same line terminates an action; a ';' on the next
    // line is the production/declaration terminator, not ours to eat.
    function consumeSameLineSemi(): void {
        const save = pos;
        while (pos < len && (text[pos] === ' ' || text[pos] === '\t')) { pos++; }
        if (text[pos] === ';') { pos++; } else { pos = save; }
    }

    function readEqualsAction(): void {
        skipWsComments();
        if (text[pos] === '{') {
            readBracedCode();
            consumeSameLineSemi();
            return;
        }
        const start = pos;
        // Pascal embedded code: statements separated by ';', whole
        // block terminated by '%' alone on a line. Detect via ':='
        // before that terminator (Rust/Java/C actions never use it).
        const termMatch = /\n[ \t]*%[ \t]*\r?\n/.exec(text.substring(start));
        if (termMatch) {
            const block = text.substring(start, start + termMatch.index);
            if (block.includes(':=') && !/^\s*%/m.test(block)) {
                pos = start + termMatch.index + termMatch[0].length;
                embedded.push({ nodeType: NodeType.Embedded, offset: start, length: pos - start, end: pos });
                collectDollarRefs(start, pos);
                return;
            }
        }
        let depth = 0;
        let beginDepth = 0; // Pascal BEGIN..END blocks contain ';'
        while (pos < len) {
            const ch = text[pos];
            if (/[A-Za-z_]/.test(ch) && (pos === start || !/[\w]/.test(text[pos - 1]))) {
                const w = /^[A-Za-z_]\w*/.exec(text.substring(pos));
                if (w) {
                    const up = w[0].toUpperCase();
                    if (up === 'BEGIN' || up === 'CASE') { beginDepth++; }
                    else if (up === 'END' && beginDepth > 0) { beginDepth--; }
                    pos += w[0].length;
                    continue;
                }
            }
            if (ch === '%' && depth === 0 && beginDepth === 0 &&
                /^%[ \t]*(\r?\n|$)/.test(text.substring(pos))) {
                break; // Pascal embedded-code terminator
            }
            if (ch === '{' || ch === '(' || ch === '[') { depth++; pos++; }
            else if (ch === '}' || ch === ')' || ch === ']') {
                if (depth === 0) { break; }
                depth--; pos++;
            } else if (ch === ';' && depth === 0 && beginDepth === 0) { pos++; break; }
            else if (ch === '"' || ch === "'") { skipQuoted(); }
            else if (text.startsWith('//', pos)) { while (pos < len && text[pos] !== '\n') { pos++; } }
            else if (text.startsWith('/*', pos)) {
                const close = text.indexOf('*/', pos + 2);
                pos = close === -1 ? len : close + 2;
            } else if (ch === '\n' && depth === 0) {
                const rest = text.substring(pos + 1);
                const next = /^\s*(;|%%|%[A-Za-z<>0-9]|%[ \t]*\r?\n|\||[A-Za-z_][\w-]*\s*:)/.exec(rest);
                if (next) { pos++; break; }
                pos++;
            } else { pos++; }
        }
        embedded.push({ nodeType: NodeType.Embedded, offset: start, length: pos - start, end: pos });
        collectDollarRefs(start, pos);
    }

    function readRegex(): void {
        pos++;
        let inClass = false;
        let classStart = -1;
        while (pos < len) {
            const ch = text[pos];
            if (ch === '\\') { pos += 2; continue; }
            if (ch === '\n') { return; }
            if (inClass) {
                if (ch === ']' && pos > classStart + 1 &&
                    !(pos === classStart + 2 && text[classStart + 1] === '^')) {
                    inClass = false;
                }
                pos++;
                continue;
            }
            if (ch === '[') { inClass = true; classStart = pos; pos++; continue; }
            if (ch === '/') { pos++; return; }
            pos++;
        }
    }

    function readTypeTag(node: Node): string {
        skipWsComments();
        if (text[pos] !== '<') { return ''; }
        node.typeOffset = pos;
        pos++;
        const start = pos;
        let depth = 1;
        while (pos < len && depth > 0) {
            if (text[pos] === '<') { depth++; }
            else if (text[pos] === '>') { depth--; if (depth === 0) { break; } }
            pos++;
        }
        const inner = text.substring(start, pos).trim();
        node.typeEnd = pos;
        if (text[pos] === '>') { pos++; }
        const nameMatch = /^[A-Za-z_]\w*/.exec(inner);
        if (nameMatch) {
            const at = text.indexOf(nameMatch[0], start);
            pendingTypeRefs.push({ name: nameMatch[0], offset: at, end: at + nameMatch[0].length });
            return nameMatch[0];
        }
        return inner;
    }

    function atDirective(): string | undefined {
        if (text[pos] !== '%') { return undefined; }
        if (text.startsWith('%%', pos)) { return '%%'; }
        if (text.startsWith('%{', pos)) { return '%{'; }
        const m = /^%([A-Za-z]+|[<>0-9])/.exec(text.substring(pos));
        return m ? m[1] : undefined;
    }

    function parseTokenEntries(directive: string, node: Node): void {
        const type = readTypeTag(node);
        for (;;) {
            skipWsComments();
            if (pos >= len || atDirective() !== undefined) { return; }
            if (text[pos] === ',' || text[pos] === ';') { pos++; continue; }
            const lit = readLiteral();
            const entry = lit || readWord();
            if (!entry) { pos++; continue; }
            const number = readNumber();
            skipWsComments();
            let display: string | undefined;
            if (text[pos] === ':') {
                pos++;
                const d = readLiteral();
                if (d) { display = d.name.slice(1, -1); }
            }
            skipWsComments();
            if (text[pos] === '[') {
                const close = text.indexOf(']', pos);
                if (close !== -1) { pos = close + 1; }
                skipWsComments();
            }
            let detail = `%${directive}${type ? ` <${type}>` : ''} ${entry.name}`;
            if (number) { detail += ` ${number}`; }
            if (display) { detail += ` : "${display}"`; }
            const sym = defineToken(entry.offset, entry.end, entry.name, type, detail, number);
            if (display) { sym.displayName = display; }
            skipWsComments();
            if (text[pos] === '/') {
                readRegex();
                skipWsComments();
                if (text[pos] === '=') { pos++; readEqualsAction(); }
                else if (text[pos] === '{') { readBracedCode(); consumeSameLineSemi(); }
            } else if (text[pos] === '=') {
                pos++;
                readEqualsAction();
            } else if (text[pos] === '{') {
                readBracedCode();
                consumeSameLineSemi();
            }
        }
    }

    function parseTypeEntries(directive: string, node: Node): void {
        const type = readTypeTag(node);
        for (;;) {
            skipWsComments();
            if (pos >= len || atDirective() !== undefined) { return; }
            if (text[pos] === ',' || text[pos] === ';') { pos++; continue; }
            const w = readWord();
            if (!w) { pos++; continue; }
            const old = symbols[w.name];
            if (old) {
                old.references.push([w.offset, w.end]);
                if (type && !old.type) { old.type = type; }
            } else {
                symbols[w.name] = makeSymbol('nonterminal', w.offset, w.end, w.name, type,
                    `%${directive}${type ? ` <${type}>` : ''} ${w.name}`);
            }
        }
    }

    function parseStructFields(start: number, end: number): void {
        const body = text.substring(start, end);
        const lines = body.split('\n');
        let offset = start;
        for (const line of lines) {
            const trimmed = line.trim()
                .replace(/^(public|private|protected|static|final)\s+/, '')
                .replace(/^(public|private|protected|static|final)\s+/, '');
            const rust = /^(?:pub\s+)?([A-Za-z_]\w*)\s*:/.exec(trimmed);
            const java = /^[\w<>\[\]., ?]+?\s+([A-Za-z_]\w*)\s*(?:=[^;]*)?;/.exec(trimmed);
            const m = rust || (trimmed.split('=')[0].includes('(') ? null : java);
            if (m && !/^(pub|fn|return|if|while|for)$/.test(m[1])) {
                const at = offset + line.indexOf(m[1]);
                defineType(at, at + m[1].length, m[1], trimmed.replace(/[,;]$/, ''));
            }
            offset += line.length + 1;
        }
    }

    function parseDeclarations(): void {
        for (;;) {
            skipWsComments();
            if (pos >= len) { return; }
            if (text.startsWith('%%', pos)) { return; }
            if (text.startsWith('%{', pos)) {
                const start = pos;
                const close = text.indexOf('%}', pos + 2);
                pos = close === -1 ? len : close + 2;
                embedded.push({ nodeType: NodeType.Embedded, offset: start, length: pos - start, end: pos });
                continue;
            }
            const directive = atDirective();
            if (directive === undefined) {
                if (text[pos] === '{') { readBracedCode(); continue; }
                pos++;
                continue;
            }
            const dirOffset = pos;
            pos += 1 + directive.length;
            const node: Node = { nodeType: NodeType.Directive, offset: dirOffset, length: 0, end: pos, name: directive };
            nodes.push(node);
            switch (directive) {
                case 'token': case 'term':
                    node.nodeType = NodeType.Token;
                    parseTokenEntries(directive, node);
                    break;
                case 'left': case 'right': case 'binary': case 'nonassoc': case '<': case '>': case '2':
                    node.nodeType = NodeType.Precedence;
                    parseTokenEntries(directive, node);
                    break;
                case 'type': case 'symbol':
                    node.nodeType = NodeType.Type;
                    parseTypeEntries(directive, node);
                    break;
                case 'declare': {
                    for (;;) {
                        skipWsComments();
                        if (text[pos] !== '<') { break; }
                        const fake: Node = { nodeType: NodeType.Directive, offset: pos, length: 0, end: pos };
                        const before = pendingTypeRefs.length;
                        const name = readTypeTag(fake);
                        if (name) {
                            const ref = pendingTypeRefs.splice(before, 1)[0];
                            defineType(ref.offset, ref.end, name, `%declare <${name}>`);
                        }
                        skipWsComments();
                        if (text[pos] === ';' || text[pos] === ',') { pos++; }
                    }
                    break;
                }
                case 'struct': case 'union': case 'class': case 'stack': {
                    skipWsComments();
                    if (text[pos] === '{') {
                        const [s, e] = readBracedCode();
                        parseStructFields(s + 1, e - 1);
                    } else {
                        const start = pos;
                        while (pos < len && !/^%[ \t]*$/m.test(text.substring(pos, pos + 2)) &&
                               atDirective() === undefined) {
                            const nl = text.indexOf('\n', pos);
                            pos = nl === -1 ? len : nl + 1;
                            skipWsComments();
                            if (text[pos] === '%' && /^%[ \t]*(\r?\n|$)/.test(text.substring(pos))) { break; }
                        }
                        parseStructFields(start, pos);
                        if (text[pos] === '%') { pos++; }
                    }
                    break;
                }
                case 'lexer': {
                    skipWsComments();
                    if (text[pos] === '[') {
                        const close = text.indexOf(']', pos);
                        if (close !== -1) { pos = close + 1; }
                    }
                    skipWsComments();
                    if (text[pos] === '=') { pos++; readEqualsAction(); }
                    else if (text[pos] === '{') { readBracedCode(); }
                    break;
                }
                case 'start': {
                    const w = readWord();
                    if (w) { pendingRefs.push({ name: w.name, offset: w.offset, end: w.end, dollar: false }); }
                    break;
                }
                case 'error': {
                    for (;;) {
                        skipWsComments();
                        if (pos >= len || atDirective() !== undefined) { break; }
                        if (text[pos] === ',' || text[pos] === ';') { pos++; continue; }
                        const lit = readLiteral();
                        const entry = lit || readWord();
                        if (!entry) { pos++; continue; }
                        const sym = defineToken(entry.offset, entry.end, entry.name, '', `%error ${entry.name}`);
                        sym.used = true;
                    }
                    break;
                }
                case 'name': {
                    const w = readWord();
                    if (w) {
                        pendingRefs.push({ name: w.name, offset: w.offset, end: w.end, dollar: false });
                        skipWsComments();
                        if (text[pos] === ':') {
                            pos++;
                            const d = readLiteral();
                            if (d) { pendingNames.push({ name: w.name, display: d.name.slice(1, -1) }); }
                        }
                    }
                    break;
                }
                case 'group': {
                    const w = readWord();
                    if (w) {
                        let display: string | undefined;
                        skipWsComments();
                        if (text[pos] === ':') {
                            pos++;
                            const d = readLiteral();
                            if (d) { display = d.name.slice(1, -1); }
                        }
                        const sym = makeSymbol('group', w.offset, w.end, w.name, '',
                            `%group ${w.name}${display ? ` : "${display}"` : ''}`);
                        sym.displayName = display;
                        sym.used = true;
                        groups[w.name] = sym;
                        for (;;) {
                            skipWsComments();
                            if (pos >= len || atDirective() !== undefined) { break; }
                            if (text[pos] === ',' || text[pos] === ';') { pos++; continue; }
                            const lit = readLiteral();
                            const member = lit || readWord();
                            if (!member) { pos++; continue; }
                            pendingRefs.push({ name: member.name, offset: member.offset, end: member.end, dollar: false });
                        }
                    }
                    break;
                }
                default:
                    while (pos < len && text[pos] !== '\n') { pos++; }
                    break;
            }
            node.end = pos;
            node.length = node.end - node.offset;
        }
    }

    function parseRules(): void {
        rulesRange[0] = pos;
        pos += 2;
        for (;;) {
            skipWsComments();
            if (pos >= len) { rulesRange[1] = pos; return; }
            if (text.startsWith('%%', pos)) {
                rulesRange[1] = pos;
                pos += 2;
                if (pos < len) {
                    embedded.push({ nodeType: NodeType.Embedded, offset: pos, length: len - pos, end: len });
                    collectDollarRefs(pos, len);
                }
                return;
            }
            const lhs = readWord();
            if (!lhs) { pos++; continue; }
            skipWsComments();
            if (text[pos] !== ':') {
                pendingRefs.push({ name: lhs.name, offset: lhs.offset, end: lhs.end, dollar: false });
                continue;
            }
            pos++;
            let sym = symbols[lhs.name];
            if (!sym) {
                sym = makeSymbol('nonterminal', lhs.offset, lhs.end, lhs.name, '', lhs.name);
                symbols[lhs.name] = sym;
            } else {
                sym.references.push([lhs.offset, lhs.end]);
                if (sym.detail.startsWith('%type') || sym.detail.startsWith('%symbol')) {
                    sym.definition = [lhs.offset, lhs.end];
                }
            }
            sym.used = true;
            const node: Node = { nodeType: NodeType.Rule, name: lhs.name, offset: lhs.offset, length: 0, end: pos, actions: [] };
            nodes.push(node);
            for (;;) {
                skipWsComments();
                if (pos >= len || text.startsWith('%%', pos)) { break; }
                const ch = text[pos];
                if (ch === ';') { pos++; break; }
                if (ch === '|') { pos++; continue; }
                if (ch === '=') { pos++; readEqualsAction(); continue; }
                if (ch === '{') { readBracedCode(); continue; }
                if (text.startsWith('%prec', pos)) {
                    pos += '%prec'.length;
                    skipWsComments();
                    const lit = readLiteral();
                    const entry = lit || readWord();
                    if (entry) {
                        pendingRefs.push({ name: entry.name, offset: entry.offset, end: entry.end, dollar: false });
                    }
                    continue;
                }
                const lit = readLiteral();
                if (lit) {
                    components.push({
                        terminal: true, offset: lit.offset, length: lit.end - lit.offset, end: lit.end,
                        name: lit.name, type: '', used: true, definition: [-1, -1],
                        references: [[lit.offset, lit.end]], kind: 'token', detail: lit.name
                    });
                    continue;
                }
                const w = readWord();
                if (w) {
                    components.push({
                        terminal: true, offset: w.offset, length: w.end - w.offset, end: w.end,
                        name: w.name, type: '', used: true, definition: [-1, -1],
                        references: [[w.offset, w.end]], kind: 'token', detail: w.name
                    });
                    continue;
                }
                pos++;
            }
            node.end = pos;
            node.length = node.end - node.offset;
        }
    }

    parseDeclarations();
    if (text.startsWith('%%', pos)) { parseRules(); }

    function findSymbol(name: string): ISymbol | undefined {
        return symbols[name] || tokens[name] || groups[name] || types[name];
    }

    for (const ref of pendingRefs) {
        const sym = findSymbol(ref.name);
        if (sym) {
            sym.references.push([ref.offset, ref.end]);
            sym.used = true;
        }
    }
    for (const ref of pendingTypeRefs) {
        const sym = types[ref.name];
        if (sym) {
            sym.references.push([ref.offset, ref.end]);
            sym.used = true;
        } else if (Object.keys(types).length > 0) {
            addProblem(`Type <${ref.name}> was not declared with %declare or in %struct.`,
                ref.offset, ref.end, ProblemType.Warning);
        }
    }
    for (const n of pendingNames) {
        const sym = findSymbol(n.name);
        if (sym && !sym.displayName) { sym.displayName = n.display; }
    }

    for (const component of components) {
        const sym = findSymbol(component.name);
        if (sym) {
            component.terminal = sym.kind === 'token';
            component.kind = sym.kind;
            component.definition = sym.definition;
            component.type = sym.type;
            component.detail = sym.detail;
            sym.references.push([component.offset, component.end]);
            sym.used = true;
        } else if (component.name.startsWith("'") || component.name.startsWith('"')) {
            component.definition = [component.offset, component.end];
        } else if (!predefined[component.name]) {
            addProblem(`Symbol ${component.name} was not declared.`,
                component.offset, component.end, ProblemType.Warning);
        }
    }

    const all = [...Object.values(types), ...Object.values(tokens),
                 ...Object.values(symbols), ...Object.values(groups)];
    for (const sym of all) {
        sym.references.sort((a, b) => a[0] - b[0]);
        sym.references = sym.references.filter((r, i) =>
            i === 0 || r[0] !== sym.references[i - 1][0] || r[1] !== sym.references[i - 1][1]);
    }
    nodes.sort((a, b) => a.offset - b.offset);
    embedded.sort((a, b) => a.offset - b.offset);
    problems.sort((a, b) => a.offset - b.offset);

    function findNode(list: Node[], offset: number): Node | undefined {
        let best: Node | undefined;
        for (const n of list) {
            if (n.offset <= offset && offset <= n.end) {
                if (!best || n.end - n.offset < best.end - best.offset) { best = n; }
            }
        }
        return best;
    }

    return {
        embedded, nodes, types, tokens, aliases, symbols, groups, components,
        namedReferences: {}, rulesRange, problems, defines: {},
        getNodeByOffset: (offset) => findNode(nodes, offset),
        getEmbeddedNode: (offset) => findNode(embedded, offset),
        findSymbol,
        getSemanticTokens(getPos) {
            const out: SemanticTokenData[] = [];
            const seen = new Set<number>();
            const push = (offset: number, length: number, typeIdx: number, modifierSet: number) => {
                if (seen.has(offset) || length <= 0) { return; }
                seen.add(offset);
                out.push({ start: getPos(offset) as any, length, typeIdx, modifierSet });
            };
            for (const sym of all) {
                const typeIdx = sym.kind === 'token' ? SemanticTokenType.parameter
                    : sym.kind === 'type' ? SemanticTokenType.type
                    : sym.kind === 'group' ? SemanticTokenType.namespace
                    : SemanticTokenType.class;
                push(sym.definition[0], sym.definition[1] - sym.definition[0],
                    typeIdx, SemanticTokenModifier.declaration);
            }
            for (const c of components) {
                if (predefined[c.name]) {
                    push(c.offset, c.length, SemanticTokenType.keyword, SemanticTokenModifier._);
                } else if (c.kind === 'nonterminal') {
                    push(c.offset, c.length, SemanticTokenType.class, SemanticTokenModifier._);
                } else if (!c.name.startsWith("'") && !c.name.startsWith('"')) {
                    push(c.offset, c.length, SemanticTokenType.parameter, SemanticTokenModifier._);
                }
            }
            out.sort((a: any, b: any) => a.start.line - b.start.line || a.start.character - b.start.character);
            return out;
        }
    };
}
