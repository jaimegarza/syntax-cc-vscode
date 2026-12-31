import { TextDocument, Position } from 'vscode';
import { YACCDocument, ISymbol } from '../parser/syParser';

// Word (or $Name / literal) at the cursor, resolved to a symbol.
export function symbolAt(document: TextDocument, position: Position, doc: YACCDocument): ISymbol | undefined {
    const offset = document.offsetAt(position);
    const text = document.getText();
    // $Name or $Name[n] inside an action
    const dollar = /\$([A-Za-z_]\w*)/g;
    let m: RegExpExecArray | null;
    const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
    const lineEndIdx = text.indexOf('\n', offset);
    const line = text.substring(lineStart, lineEndIdx === -1 ? text.length : lineEndIdx);
    while ((m = dollar.exec(line)) !== null) {
        const start = lineStart + m.index;
        if (offset >= start && offset <= start + m[0].length) {
            return doc.findSymbol(m[1]);
        }
    }
    const range = document.getWordRangeAtPosition(position, /[A-Za-z_][\w-]*/);
    if (range) {
        return doc.findSymbol(document.getText(range));
    }
    // Literal terminal like '+'
    const lit = /'[^'\n]*'|"[^"\n]*"/g;
    while ((m = lit.exec(line)) !== null) {
        const start = lineStart + m.index;
        if (offset >= start && offset <= start + m[0].length) {
            return doc.tokens[m[0]];
        }
    }
    return undefined;
}

export function symbolDetail(sym: ISymbol): string {
    const lines = [sym.detail];
    if (sym.displayName) { lines.push(`display name: "${sym.displayName}"`); }
    if (sym.type && sym.kind !== 'type') { lines.push(`type: <${sym.type}>`); }
    if (sym.value) { lines.push(`token number: ${sym.value}`); }
    lines.push(`kind: ${sym.kind}`);
    return lines.join('\n');
}
