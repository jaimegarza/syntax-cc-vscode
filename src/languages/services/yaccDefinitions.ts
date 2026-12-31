import { TextDocument, Position, Definition, Location, Range } from 'vscode';
import { YACCDocument } from '../parser/syParser';
import { symbolAt } from './sySymbols';

export function doYACCFindDefinition(document: TextDocument, position: Position, doc: YACCDocument): Definition | null {
    const sym = symbolAt(document, position, doc);
    if (!sym) { return null; }
    return new Location(document.uri,
        new Range(document.positionAt(sym.definition[0]), document.positionAt(sym.definition[1])));
}
