import { TextDocument, CompletionList, CompletionItem, CompletionItemKind, Position } from 'vscode';
import { YACCDocument, ISymbol, predefined } from '../parser/syParser';

const keywords = ['token', 'term', 'left', 'right', 'nonassoc', 'binary', 'prec', 'start',
    'type', 'symbol', 'declare', 'union', 'stack', 'class', 'struct', 'name', 'error', 'lexer', 'group'];

function item(sym: ISymbol): CompletionItem {
    const c = new CompletionItem(sym.name);
    c.detail = sym.detail;
    c.kind = sym.kind === 'token' ? CompletionItemKind.Field
        : sym.kind === 'type' ? CompletionItemKind.TypeParameter
        : sym.kind === 'group' ? CompletionItemKind.Module
        : CompletionItemKind.Class;
    if (sym.displayName) { c.documentation = `display name: "${sym.displayName}"`; }
    return c;
}

export function doYACCComplete(document: TextDocument, position: Position, doc: YACCDocument): CompletionItem[] | CompletionList {
    const offset = document.offsetAt(position);
    const text = document.getText();
    const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
    const prefix = text.substring(lineStart, offset);

    // Directive keyword after '%' at line start (declarations section).
    if (/^\s*%[\w<>]*$/.test(prefix) && offset < doc.rulesRange[0]) {
        return keywords.map(k => {
            const c = new CompletionItem(k);
            c.detail = 'Syntax directive';
            c.kind = CompletionItemKind.Keyword;
            return c;
        });
    }

    // $Name inside an action / lexer code.
    if (/\$[\w]*$/.test(prefix)) {
        const result: CompletionItem[] = [];
        for (const sym of [...Object.values(doc.symbols), ...Object.values(doc.tokens)]) {
            if (/^[A-Za-z_]/.test(sym.name)) { result.push(item(sym)); }
        }
        for (const special of ['$$', '$+', '$t', '$r']) {
            const c = new CompletionItem(special);
            c.detail = 'predefined';
            c.kind = CompletionItemKind.Variable;
            c.insertText = special.slice(1);
            result.push(c);
        }
        return result;
    }

    // Inside <type> on a declaration line.
    if (/%(token|term|left|right|binary|nonassoc|type|symbol|declare)\s*<[^>]*$/.test(prefix)) {
        return Object.values(doc.types).map(item);
    }

    if (doc.getEmbeddedNode(offset) !== undefined) {
        return [];
    }

    const inRules = offset >= doc.rulesRange[0] && offset <= doc.rulesRange[1];
    const directiveLine = /^\s*%(start|name|group|error|prec)\b/.test(prefix) || /%prec\s+[\w']*$/.test(prefix);
    if (inRules || directiveLine) {
        const result: CompletionItem[] = [];
        for (const sym of Object.values(doc.symbols)) { result.push(item(sym)); }
        for (const sym of Object.values(doc.tokens)) { result.push(item(sym)); }
        for (const name of Object.keys(predefined)) {
            const c = new CompletionItem(name);
            c.detail = predefined[name];
            c.kind = CompletionItemKind.Keyword;
            result.push(c);
        }
        return result;
    }

    if (/^\s*%(type|symbol)\b/.test(prefix)) {
        return Object.values(doc.symbols).map(item);
    }

    return [];
}
