import { TextDocument, Hover, Position, MarkdownString } from 'vscode';
import { YACCDocument, predefined } from '../parser/syParser';
import { symbolAt, symbolDetail } from './sySymbols';

export function doYACCHover(document: TextDocument, position: Position, doc: YACCDocument): Hover | null {
    const sym = symbolAt(document, position, doc);
    if (sym) {
        const md = new MarkdownString();
        md.appendCodeblock(symbolDetail(sym), 'sy');
        return { contents: [md] };
    }
    const range = document.getWordRangeAtPosition(position);
    const word = range ? document.getText(range) : '';
    if (predefined[word]) {
        return { contents: [new MarkdownString(predefined[word])] };
    }
    return null;
}
