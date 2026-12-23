const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');

async function run() {
    const ext = vscode.extensions.getExtension('lewisisworking.chevron-lists');
    assert.ok(ext, 'Extension lewisisworking.chevron-lists was not found');

    const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    assert.ok(workspaceFolder, 'No workspace folder was opened for the smoke test');

    const errors = [];
    const originalConsoleError = console.error.bind(console);
    console.error = (...args) => {
        errors.push(args.map((arg) => String(arg)).join(' '));
        originalConsoleError(...args);
    };

    try {
        const smokePath = path.join(workspaceFolder, 'smoke.md');
        await fs.writeFile(smokePath, '> Tasks\n>> 1. a\n>> 1. b\n>> 5. c\n', 'utf8');

        const document = await vscode.workspace.openTextDocument(vscode.Uri.file(smokePath));
        await vscode.window.showTextDocument(document);

        await ext.activate();
        assert.equal(ext.isActive, true, 'Extension did not activate');
        assert.equal(document.languageId, 'markdown', `Expected markdown document, got ${document.languageId}`);

        const registered = new Set(await vscode.commands.getCommands(true));
        const declared = ext.packageJSON.contributes.commands.map((command) => command.command);
        const missing = declared.filter((command) => !registered.has(command));
        assert.deepEqual(missing, [], `Missing registered commands: ${missing.join(', ')}`);

        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand('chevron-lists.fixNumbering');
        assert.equal(document.lineAt(1).text, '>> 1. a', `Unexpected line 2: ${document.lineAt(1).text}`);
        assert.equal(document.lineAt(2).text, '>> 2. b', `Unexpected line 3: ${document.lineAt(2).text}`);
        assert.equal(document.lineAt(3).text, '>> 3. c', `Unexpected line 4: ${document.lineAt(3).text}`);

        const chevronErrors = errors.filter((message) => message.toLowerCase().includes('chevron'));
        assert.deepEqual(chevronErrors, [], `console.error reported chevron errors during activation: ${chevronErrors.join(' | ')}`);
    } finally {
        console.error = originalConsoleError;
    }
}

module.exports = { run };
