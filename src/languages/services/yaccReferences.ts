import { TextDocument, Position, Location, Range } from 'vscode';
import { YACCDocument } from '../parser/syParser';
import { symbolAt } from './sySymbols';

export function doYACCFindReferences(document: TextDocument, position: Position, doc: YACCDocument): Location[] {
    const sym = symbolAt(document, position, doc);
    if (!sym) { return []; }
    return sym.references.map(r =>
        new Location(document.uri, new Range(document.positionAt(r[0]), document.positionAt(r[1]))));
}
