import * as vscode from 'vscode';
import { newSemanticTokenProvider } from './modes/semanticProvider';
import { getLanguageModes } from './modes/languageModes';
import { runSafe } from './runner';
const pendingValidationRequests: { [uri: string]: ReturnType<typeof setTimeout> } = {};
const validationDelayMs = 500;

const languageModes = getLanguageModes({ 'syntax-cc': true })
const semanticProvider = newSemanticTokenProvider(languageModes)

const selector: vscode.DocumentSelector = [{ scheme: 'file', language: 'syntax-cc' }]
const experimental = () => vscode.workspace.getConfiguration('syntax-cc').get<boolean>('experimental.enabled', false);
const validationEnabled = () => vscode.workspace.getConfiguration('syntax-cc').get<boolean>('validation.enabled', false);
const diagnostics = vscode.languages.createDiagnosticCollection();

let configurationChanged = false;

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(diagnostics);

	context.subscriptions.push(vscode.languages.registerCompletionItemProvider(selector, {
		async provideCompletionItems(document, position, token): Promise<vscode.CompletionItem[] | vscode.CompletionList | null> {
			return runSafe(() => {
				const mode = languageModes.getMode(document.languageId);
				if (!mode || !mode.doComplete) {
					return { isIncomplete: true, items: [] };
				}
				const doComplete = mode.doComplete!;
				return doComplete(document, position);
			}, null, `Error while computing completion for ${document.uri.toString()}`, token);
		}
	}, '%', '<', '{'));

	if (experimental()) context.subscriptions.push(vscode.languages.registerHoverProvider(selector, {
		async provideHover(document, position, token): Promise<vscode.Hover | null> {
			return runSafe(() => {
				const mode = languageModes.getMode(document.languageId);
				if (!mode || !mode.doHover) {
					return null;
				}
				return mode.doHover(document, position);
			}, null, `Error while computing hover for ${document.uri.toString()}`, token);
		}
	}));

	if (experimental()) context.subscriptions.push(vscode.languages.registerTypeDefinitionProvider(selector, {
		async provideTypeDefinition(document, position, token): Promise<vscode.Location | vscode.Location[] | null> {
			return runSafe(() => {
				const mode = languageModes.getMode(document.languageId);
				if (!mode || !mode.findTypeDefinition) {
					return null;
				}
				return mode.findTypeDefinition(document, position);
			}, null, `Error while computing find type definition for ${document.uri.toString()}`, token);
		}
	}));

	if (experimental()) context.subscriptions.push(vscode.languages.registerDefinitionProvider(selector, {
		async provideDefinition(document, position, token): Promise<vscode.Location | vscode.Location[] | null> {
			return runSafe(() => {
				const mode = languageModes.getMode(document.languageId);
				if (!mode || !mode.findDefinition) {
					return null;
				}
				return mode.findDefinition(document, position);
			}, null, `Error while computing find definition for ${document.uri.toString()}`, token);
		}
	}));

	if (experimental()) context.subscriptions.push(vscode.languages.registerRenameProvider(selector, {
		async provideRenameEdits(document, position, newName, token): Promise<vscode.WorkspaceEdit | null> {
			return runSafe(() => {
				const mode = languageModes.getMode(document.languageId);
				if (!mode || !mode.doRename) {
					return null;
				}
				return mode.doRename(document, position, newName);
			}, null, `Error while computing find definition for ${document.uri.toString()}`, token);
		}
	}));

	if (experimental()) context.subscriptions.push(vscode.languages.registerReferenceProvider(selector, {
		async provideReferences(document, position, context, token): Promise<vscode.Location[] | null> {
			return runSafe(() => {
				const mode = languageModes.getMode(document.languageId);
				if (!mode || !mode.findReferences) {
					return null;
				}
				return mode.findReferences(document, position);
			}, null, `Error while computing find references for ${document.uri.toString()}`, token);
		}
	}));

	if (experimental()) context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider('syntax-cc', {
		async provideDocumentSemanticTokens(document, token): Promise<vscode.SemanticTokens | null> {
			return runSafe(() => {
				return semanticProvider.getSemanticTokens(document);
			}, null, `Error while computing semantic tokens for ${document.uri.toString()}`, token);
		}
	}, new vscode.SemanticTokensLegend(semanticProvider.legend.types, semanticProvider.legend.modifiers)));

	// The content of a text document has changed. 
	context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(change => {
		triggerValidation(change.document);
	}));

	// A document has closed: clear all diagnostics
	context.subscriptions.push(vscode.workspace.onDidCloseTextDocument(document => {
		cleanPendingValidation(document);
		diagnostics.set(document.uri, []);
	}));

	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
		if (editor) {
			if (configurationChanged) {
				validateTextDocument(editor.document, true);
			} else {
				triggerValidation(editor.document);
			}
		}
	}));

	// Configuration is changed, trigger validation
	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
		configurationChanged = event.affectsConfiguration('syntax-cc');
	}));

	if (vscode.window.activeTextEditor) {
		triggerValidation(vscode.window.activeTextEditor.document);
	}
}

function cleanPendingValidation(textDocument: vscode.TextDocument): void {
	const request = pendingValidationRequests[textDocument.uri.toString()];
	if (request) {
		clearTimeout(request);
		delete pendingValidationRequests[textDocument.uri.toString()];
	}
}

function triggerValidation(textDocument: vscode.TextDocument): void {
	cleanPendingValidation(textDocument);
	pendingValidationRequests[textDocument.uri.toString()] = setTimeout(() => {
		delete pendingValidationRequests[textDocument.uri.toString()];
		validateTextDocument(textDocument);
	}, validationDelayMs);
}

async function validateTextDocument(document: vscode.TextDocument, force?: boolean) {
	if (!validationEnabled()) { diagnostics.set(document.uri, []); return null; }
	const mode = languageModes.getMode(document.languageId);
	if (!mode || !mode.doValidation) {
		return null;
	}
	diagnostics.set(document.uri, mode.doValidation(document, force));
	configurationChanged = false;
}