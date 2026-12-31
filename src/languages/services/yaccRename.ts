import { TextDocument, Position, Range, WorkspaceEdit } from 'vscode';
import { YACCDocument } from '../parser/syParser';
import { symbolAt } from './sySymbols';

export function doYACCRename(document: TextDocument, position: Position, newName: string, doc: YACCDocument): WorkspaceEdit | null {
    const sym = symbolAt(document, position, doc);
    if (!sym || !/^[A-Za-z_][\w-]*$/.test(newName)) { return null; }
    if (sym.name.startsWith("'") || sym.name.startsWith('"')) { return null; }
    const edits = new WorkspaceEdit();
    for (const r of sym.references) {
        edits.replace(document.uri,
            new Range(document.positionAt(r[0]), document.positionAt(r[1])), newName);
    }
    return edits;
}
