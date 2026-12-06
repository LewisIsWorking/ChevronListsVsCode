import * as vscode from 'vscode';
import { isHeader } from './patterns';

export interface RenameHistoryEntry {
    from: string;
    to: string;
    at: number;
    file: string;
}

const MAX_HISTORY = 20;
const HISTORY_KEY = 'chevron-lists.renameHistory';
const history: RenameHistoryEntry[] = [];
let extContext: vscode.ExtensionContext | undefined;

export function initRenameHistory(context: vscode.ExtensionContext): void {
    extContext = context;
    const stored: RenameHistoryEntry[] = context.workspaceState.get<RenameHistoryEntry[]>(HISTORY_KEY, []) || [];
    history.length = 0;
    for (const entry of stored.slice(0, MAX_HISTORY)) {
        if (entry && typeof entry.from === 'string' && typeof entry.to === 'string' && entry.from.trim() && entry.to.trim()) {
            history.push({
                from: entry.from,
                to: entry.to,
                at: typeof entry.at === 'number' ? entry.at : Date.now(),
                file: typeof entry.file === 'string' ? entry.file : '',
            });
        }
    }
}

async function persistHistory(): Promise<void> {
    if (!extContext) { return; }
    await extContext.workspaceState.update(HISTORY_KEY, [...history]);
}

export function recordRename(from: string, to: string, file: string): void {
    if (!from.trim() || !to.trim() || from === to) { return; }
    const top = history[0];
    if (top && top.from === from && top.to === to && top.file === file) {
        top.at = Date.now();
        void persistHistory();
        return;
    }
    history.unshift({ from, to, at: Date.now(), file });
    if (history.length > MAX_HISTORY) { history.length = MAX_HISTORY; }
    void persistHistory();
}

export function getRenameHistory(): readonly RenameHistoryEntry[] {
    return history;
}

export function clearRenameHistory(): void {
    history.length = 0;
    void persistHistory();
}

function formatWhen(at: number): string {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export async function onShowRenameHistory(): Promise<void> {
    if (history.length === 0) {
        vscode.window.showInformationMessage('CL: No section renames recorded yet');
        return;
    }

    interface Pick extends vscode.QuickPickItem { entry: RenameHistoryEntry; }
    const items: Pick[] = history.map(entry => ({
        label: `$(history) ${entry.from} -> ${entry.to}`,
        description: formatWhen(entry.at),
        detail: entry.file,
        entry,
    }));

    const pick = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select a rename to review or undo',
        matchOnDetail: true,
    });
    if (!pick) { return; }

    const action = await vscode.window.showQuickPick(
        [
            { label: '$(discard) Rename back', description: `Restore "${pick.entry.from}" in the active file`, action: 'undo' },
            { label: '$(clippy) Copy old name', description: pick.entry.from, action: 'copy-old' },
            { label: '$(clippy) Copy new name', description: pick.entry.to, action: 'copy-new' },
        ],
        { placeHolder: `${pick.entry.from} -> ${pick.entry.to}` },
    );
    if (!action) { return; }

    if (action.action === 'copy-old') {
        await vscode.env.clipboard.writeText(pick.entry.from);
        vscode.window.showInformationMessage(`CL: Copied "${pick.entry.from}"`);
        return;
    }
    if (action.action === 'copy-new') {
        await vscode.env.clipboard.writeText(pick.entry.to);
        vscode.window.showInformationMessage(`CL: Copied "${pick.entry.to}"`);
        return;
    }

    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'markdown') {
        vscode.window.showInformationMessage('CL: Open a markdown file to rename back');
        return;
    }
    const doc = editor.document;
    let headerLine = -1;
    let hasHeaders = false;
    for (let i = 0; i < doc.lineCount; i++) {
        const lineText = doc.lineAt(i).text;
        if (isHeader(lineText)) {
            hasHeaders = true;
            if (lineText.replace(/^> /, '').trim() === pick.entry.to) {
                headerLine = i;
                break;
            }
        }
    }
    if (headerLine < 0) {
        const msg = hasHeaders
            ? `CL: Could not find section "${pick.entry.to}" in the active file`
            : 'CL: No section headers found in the active file';
        vscode.window.showInformationMessage(msg);
        return;
    }

    const oldName = pick.entry.to;
    const cleanNew = pick.entry.from;
    let linkUpdates = 0;
    await editor.edit(eb => {
        eb.replace(doc.lineAt(headerLine).range, `> ${cleanNew}`);
        for (let i = 0; i < doc.lineCount; i++) {
            if (i === headerLine) { continue; }
            const text = doc.lineAt(i).text;
            if (!text.includes(`[[${oldName}]]`)) { continue; }
            eb.replace(doc.lineAt(i).range, text.split(`[[${oldName}]]`).join(`[[${cleanNew}]]`));
            linkUpdates++;
        }
    });
    recordRename(oldName, cleanNew, doc.uri.fsPath);
    vscode.window.showInformationMessage(
        `CL: Renamed back to "${cleanNew}"${linkUpdates > 0 ? ` - updated ${linkUpdates} link${linkUpdates === 1 ? '' : 's'}` : ''}`
    );
}
