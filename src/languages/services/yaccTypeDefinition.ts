import { TextDocument, Position, Definition, Location, Range } from 'vscode';
import { YACCDocument } from '../parser/syParser';
import { symbolAt } from './sySymbols';

export function doYACCFindTypeDefinition(document: TextDocument, position: Position, doc: YACCDocument): Definition | null {
    const sym = symbolAt(document, position, doc);
    if (!sym || !sym.type) { return null; }
    const type = doc.types[sym.type];
    if (!type) { return null; }
    return new Location(document.uri,
        new Range(document.positionAt(type.definition[0]), document.positionAt(type.definition[1])));
}
