import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import * as vscode from 'vscode';
import { openEditor, deactivate } from './helpers/editorHarness';
import { onRenameSection } from '../renameSectionCommands';
import { onShowRenameHistory, getRenameHistory, clearRenameHistory, recordRename } from '../renameHistory';

const mock = vscode as unknown as {
    __reset(): void;
    recorded: { info: string[]; clipboard: string };
    queued: { inputBox: (string | undefined)[]; quickPick: unknown[] };
};

describe('rename history', () => {
    beforeEach(() => {
        mock.__reset();
        clearRenameHistory();
    });
    afterEach(() => deactivate());

    it('records renames made via CL: Rename Section', async () => {
        openEditor(['> Old', '>> - item'], { cursor: 0 });
        mock.queued.inputBox.push('New');
        await onRenameSection();
        expect(getRenameHistory()).toHaveLength(1);
        expect(getRenameHistory()[0].from).toBe('Old');
        expect(getRenameHistory()[0].to).toBe('New');
    });

    it('shows a message when there is no rename history', async () => {
        openEditor(['> S'], { cursor: 0 });
        await onShowRenameHistory();
        expect(mock.recorded.info).toContain('CL: No section renames recorded in this session');
    });

    it('copies the old name from a selected history entry', async () => {
        openEditor(['> Old', '>> - item'], { cursor: 0 });
        mock.queued.inputBox.push('New');
        await onRenameSection();
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-old' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('Old');
        expect(mock.recorded.info).toContain('CL: Copied "Old"');
    });

    it('copies the new name from a selected history entry', async () => {
        openEditor(['> Old', '>> - item'], { cursor: 0 });
        mock.queued.inputBox.push('New');
        await onRenameSection();
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-new' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('New');
        expect(mock.recorded.info).toContain('CL: Copied "New"');
    });

    it('renames back from a selected history entry in the active file', async () => {
        const h = openEditor(['> Old', '>> - see [[Old]]'], { cursor: 0 });
        mock.queued.inputBox.push('New');
        await onRenameSection();
        expect(h.lines()[0]).toBe('> New');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(h.lines()).toEqual(['> Old', '>> - see [[Old]]']);
        expect(getRenameHistory()[0].from).toBe('New');
        expect(getRenameHistory()[0].to).toBe('Old');
    });

    it('shows a clear message when active file has no headers for rename-back', async () => {
        openEditor(['> Old', '>> - item'], { cursor: 0 });
        mock.queued.inputBox.push('New');
        await onRenameSection();
        // Switch to a file with no headers
        openEditor(['plain text', 'no headers here'], { cursor: 0 });
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(mock.recorded.info).toContain('CL: No section headers found in the active file');
    });

    it('shows a clear message when target section is missing but file has headers', async () => {
        openEditor(['> Old', '>> - item'], { cursor: 0 });
        mock.queued.inputBox.push('New');
        await onRenameSection();
        // Switch to a file with different headers
        openEditor(['> Different', '>> - item'], { cursor: 0 });
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(mock.recorded.info).toContain('CL: Could not find section "New" in the active file');
    });

    it('supports undo-redo cycle through rename history', async () => {
        const h = openEditor(['> Alpha', '>> - see [[Alpha]]'], { cursor: 0 });
        mock.queued.inputBox.push('Beta');
        await onRenameSection();
        expect(h.lines()[0]).toBe('> Beta');

        // Undo: Beta -> Alpha
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(h.lines()).toEqual(['> Alpha', '>> - see [[Alpha]]']);

        // Redo: Alpha -> Beta (history now has Beta->Alpha as newest)
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(h.lines()).toEqual(['> Beta', '>> - see [[Beta]]']);
        expect(getRenameHistory()[0].from).toBe('Alpha');
        expect(getRenameHistory()[0].to).toBe('Beta');
    });

    it('caps rename history at MAX_HISTORY', () => {
        for (let i = 0; i < 25; i++) {
            recordRename(`from-${i}`, `to-${i}`, `file-${i}.md`);
        }
        const history = getRenameHistory();
        expect(history).toHaveLength(20);
        expect(history[0].from).toBe('from-24');
        expect(history[19].from).toBe('from-5');
    });
});
