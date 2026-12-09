import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import * as vscode from 'vscode';
import { openEditor, deactivate } from './helpers/editorHarness';
import { onRenameSection } from '../renameSectionCommands';
import { onShowRenameHistory, getRenameHistory, clearRenameHistory, recordRename, initRenameHistory } from '../renameHistory';

const mock = vscode as unknown as {
    __reset(): void;
    recorded: { info: string[]; clipboard: string; quickPickCalls: { items: unknown; options: unknown }[] };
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
        expect(mock.recorded.info).toContain('CL: No section renames recorded yet');
    });

    it('onShowRenameHistory shows "no renames" message when history is empty after clear', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        recordRename('Old', 'New', 'test.md');
        clearRenameHistory();

        openEditor(['> S'], { cursor: 0 });
        await onShowRenameHistory();

        expect(mock.recorded.info).toContain('CL: No section renames recorded yet');
        expect(mock.recorded.quickPickCalls).toHaveLength(0);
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

    it('does nothing when rename history action picker is cancelled', async () => {
        const h = openEditor(['> Old', '>> - item'], { cursor: 0 });
        mock.queued.inputBox.push('New');
        await onRenameSection();
        const before = h.lines();
        const historyBefore = getRenameHistory().map(e => ({ ...e }));
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push(undefined); // cancel action
        await onShowRenameHistory();
        expect(h.lines()).toEqual(before);
        expect(getRenameHistory()).toEqual(historyBefore);
        expect(mock.recorded.clipboard).toBe('');
        expect(mock.recorded.info).not.toContain('CL: Copied "Old"');
        expect(mock.recorded.info).not.toContain('CL: Copied "New"');
    });

    it('does nothing when rename history picker is cancelled', async () => {
        const h = openEditor(['> Old', '>> - item'], { cursor: 0 });
        recordRename('Old', 'New', 'test.md');
        const beforeLines = h.lines();
        const historyBefore = getRenameHistory().map(e => ({ ...e }));
        mock.queued.quickPick.push(undefined); // cancel history picker
        await onShowRenameHistory();
        expect(h.lines()).toEqual(beforeLines);
        expect(getRenameHistory()).toEqual(historyBefore);
        expect(mock.recorded.clipboard).toBe('');
        expect(mock.recorded.info).toEqual([]);
    });

    it('passes history entries to quick pick with label, detail, and file', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('Old Name', 'New Name', 'notes.md');
        mock.queued.quickPick.push(undefined); // cancel picker
        await onShowRenameHistory();
        expect(mock.recorded.quickPickCalls).toHaveLength(1);
        const call = mock.recorded.quickPickCalls[0];
        const items = call.items as Array<{ label: string; description: string; detail: string; entry: { from: string; to: string; file: string } }>;
        expect(items).toHaveLength(1);
        expect(items[0].label).toContain('Old Name');
        expect(items[0].label).toContain('New Name');
        expect(items[0].detail).toBe('notes.md');
        expect(items[0].entry.from).toBe('Old Name');
        expect(items[0].entry.to).toBe('New Name');
        expect(items[0].entry.file).toBe('notes.md');
        expect((call.options as { placeHolder?: string }).placeHolder).toBe('Select a rename to review or undo');
    });

    it('shows rename history entries newest-first in picker order', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('FirstOld', 'FirstNew', 'a.md');
        recordRename('SecondOld', 'SecondNew', 'b.md');
        mock.queued.quickPick.push(undefined); // cancel picker
        await onShowRenameHistory();

        const call = mock.recorded.quickPickCalls[0];
        const items = call.items as Array<{ entry: { from: string; to: string; file: string } }>;
        expect(items.map(i => i.entry.from)).toEqual(['SecondOld', 'FirstOld']);
        expect(items.map(i => i.entry.to)).toEqual(['SecondNew', 'FirstNew']);
    });

    it('shows description as formatted time (HH:MM) for entries', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        const at = new Date(2026, 11, 6, 14, 5, 0, 0).getTime(); // fixed local time
        store.set('chevron-lists.renameHistory', [
            { from: 'Old', to: 'New', at, file: 'test.md' },
        ]);
        initRenameHistory(ctx);

        openEditor(['> S'], { cursor: 0 });
        mock.queued.quickPick.push(undefined); // cancel picker
        await onShowRenameHistory();

        const call = mock.recorded.quickPickCalls[0];
        const items = call.items as Array<{ description: string }>;
        const expected = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        expect(items[0].description).toBe(expected);
    });

    it('uses entry.file as detail even when file is empty string', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('Old', 'New', '');
        mock.queued.quickPick.push(undefined); // cancel picker
        await onShowRenameHistory();

        const call = mock.recorded.quickPickCalls[0];
        const items = call.items as Array<{ detail: string; entry: { file: string } }>;
        expect(items[0].detail).toBe('');
        expect(items[0].entry.file).toBe('');
    });

    it('includes matchOnDetail option in rename history picker', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('Old', 'New', 'notes.md');
        mock.queued.quickPick.push(undefined); // cancel picker
        await onShowRenameHistory();

        const call = mock.recorded.quickPickCalls[0];
        expect((call.options as { matchOnDetail?: boolean }).matchOnDetail).toBe(true);
        expect((call.options as { placeHolder?: string }).placeHolder).toBe('Select a rename to review or undo');
    });

    it('does not mutate history when copy-old or copy-new actions are used', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('A', 'B', 'a.md');
        recordRename('C', 'D', 'b.md');
        const before = getRenameHistory().map(e => ({ ...e }));

        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-old' });
        await onShowRenameHistory();

        mock.queued.quickPick.push({ entry: getRenameHistory()[1] });
        mock.queued.quickPick.push({ action: 'copy-new' });
        await onShowRenameHistory();

        expect(getRenameHistory()).toEqual(before);
    });

    it('copy actions do not persist workspaceState changes', async () => {
        const store = new Map<string, unknown>();
        let updates = 0;
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { updates++; store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        recordRename('A', 'B', 'a.md');
        const updatesAfterRecord = updates;

        openEditor(['> S'], { cursor: 0 });
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-old' });
        await onShowRenameHistory();

        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-new' });
        await onShowRenameHistory();

        expect(updates).toBe(updatesAfterRecord);
        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string }>;
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({ from: 'A', to: 'B' });
    });

    it('persists refreshed timestamp when duplicate recordRename compacts', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        const realNow = Date.now;
        let now = 1000;
        Date.now = () => now;
        try {
            recordRename('A', 'B', 'f.md');
            now = 2000;
            recordRename('A', 'B', 'f.md');
        } finally {
            Date.now = realNow;
        }

        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; at: number; file: string }>;
        expect(stored).toHaveLength(1);
        expect(stored[0].from).toBe('A');
        expect(stored[0].to).toBe('B');
        expect(stored[0].file).toBe('f.md');
        expect(stored[0].at).toBe(2000);
        expect(getRenameHistory()[0].at).toBe(2000);
    });

    it('persists a new non-duplicate recordRename entry to workspaceState', () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        recordRename('Old', 'New', 'notes.md');

        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(stored).toHaveLength(1);
        expect(stored[0]).toEqual({ from: 'Old', to: 'New', at: expect.any(Number), file: 'notes.md' });
    });

    it('uses default empty history when workspaceState key is missing on init', async () => {
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        const store = new Map<string, unknown>();
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([]);
    });

    it('keeps original non-trimmed from/to strings when values are valid on init', () => {
        const store = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [
                { from: '  Old  ', to: '  New  ', at: 123, file: 'f.md' },
            ]],
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([{ from: '  Old  ', to: '  New  ', at: 123, file: 'f.md' }]);
    });

    it('drops entries with non-string from/to values on init', () => {
        const store = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [
                { from: 123, to: 'New', at: 1, file: 'a.md' },
                { from: 'Old', to: { bad: true }, at: 2, file: 'b.md' },
                { from: 'Good', to: 'StillGood', at: 3, file: 'c.md' },
            ]],
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([{ from: 'Good', to: 'StillGood', at: 3, file: 'c.md' }]);
    });

    it('initRenameHistory drops entries with whitespace-only from or to', () => {
        const store = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [
                { from: '   ', to: 'New', at: 1, file: 'a.md' },
                { from: 'Old', to: '   ', at: 2, file: 'b.md' },
                { from: '', to: 'New', at: 3, file: 'c.md' },
                { from: 'Old', to: '', at: 4, file: 'd.md' },
                { from: 'Good', to: 'StillGood', at: 5, file: 'e.md' },
            ]],
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([{ from: 'Good', to: 'StillGood', at: 5, file: 'e.md' }]);
    });

    it('initRenameHistory keeps entries whose from/to differ only by case', () => {
        const store = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [
                { from: 'Task', to: 'task', at: 1, file: 'a.md' },
            ]],
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([{ from: 'Task', to: 'task', at: 1, file: 'a.md' }]);
    });

    it('initRenameHistory called twice replaces history with the second store\'s entries', () => {
        const storeA = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [{ from: 'A', to: 'B', at: 1, file: 'a.md' }]],
        ]);
        const ctxA = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (storeA.has(key) ? storeA.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { storeA.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        const storeB = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [{ from: 'C', to: 'D', at: 2, file: 'b.md' }]],
        ]);
        const ctxB = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (storeB.has(key) ? storeB.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { storeB.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;

        initRenameHistory(ctxA);
        expect(getRenameHistory()).toEqual([{ from: 'A', to: 'B', at: 1, file: 'a.md' }]);

        initRenameHistory(ctxB);
        expect(getRenameHistory()).toEqual([{ from: 'C', to: 'D', at: 2, file: 'b.md' }]);
    });

    it('initRenameHistory defaults missing at to a number and missing file to empty string', () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        const before = Date.now();
        store.set('chevron-lists.renameHistory', [
            { from: 'Old', to: 'New' } as unknown as { from: string; to: string; at: number; file: string },
        ]);
        initRenameHistory(ctx);
        const history = getRenameHistory();
        expect(history).toHaveLength(1);
        expect(history[0].from).toBe('Old');
        expect(history[0].to).toBe('New');
        expect(typeof history[0].at).toBe('number');
        expect(history[0].at).toBeGreaterThanOrEqual(before);
        expect(history[0].file).toBe('');
    });

    it('initRenameHistory ignores non-array stored value', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        store.set('chevron-lists.renameHistory', 'not an array');
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([]);
    });

    it('initRenameHistory ignores undefined stored value (defaults to empty)', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        store.set('chevron-lists.renameHistory', undefined);
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([]);
    });

    it('initRenameHistory tolerates stored entries that are not objects', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        store.set('chevron-lists.renameHistory', [0, 1, 2] as const);
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([]);
    });

    it('initRenameHistory ignores null stored value', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        store.set('chevron-lists.renameHistory', null);
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([]);
    });

    it('initRenameHistory clamps stored history to MAX_HISTORY entries', () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        const entries = Array.from({ length: 25 }, (_, i) => ({
            from: `Old${i}`,
            to: `New${i}`,
            at: i + 1,
            file: `f${i}.md`,
        }));
        store.set('chevron-lists.renameHistory', entries);
        initRenameHistory(ctx);

        const history = getRenameHistory();
        expect(history).toHaveLength(20);
        expect(history[0]).toEqual({ from: 'Old0', to: 'New0', at: 1, file: 'f0.md' });
        expect(history[19]).toEqual({ from: 'Old19', to: 'New19', at: 20, file: 'f19.md' });
    });

    it('stores file field as-is when non-string on recordRename', () => {
        recordRename('A', 'B', 123);
        expect(getRenameHistory()[0]).toEqual({ from: 'A', to: 'B', at: expect.any(Number), file: 123 });
    });

    it('stores empty-string file as given and persists entry', () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        recordRename('A', 'B', '');

        expect(getRenameHistory()[0].file).toBe('');
        const stored = store.get('chevron-lists.renameHistory') as Array<{ file: string }>;
        expect(stored).toHaveLength(1);
        expect(stored[0].file).toBe('');
    });

    it('copies exact names with special characters and brackets', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('Plan [v2] (draft)', 'Plan [v3] C# / C++', 'test.md');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-old' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('Plan [v2] (draft)');

        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-new' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('Plan [v3] C# / C++');
    });

    it('copies from the selected entry when history has multiple entries', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('FirstOld', 'FirstNew', 'a.md');
        recordRename('SecondOld', 'SecondNew', 'b.md');
        const history = getRenameHistory();
        expect(history[0].from).toBe('SecondOld');
        expect(history[1].from).toBe('FirstOld');

        mock.queued.quickPick.push({ entry: history[1] });
        mock.queued.quickPick.push({ action: 'copy-old' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('FirstOld');
        expect(mock.recorded.info).toContain('CL: Copied "FirstOld"');

        mock.queued.quickPick.push({ entry: history[1] });
        mock.queued.quickPick.push({ action: 'copy-new' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('FirstNew');
        expect(mock.recorded.info).toContain('CL: Copied "FirstNew"');
    });

    it('renames back using selected older entry when history has multiple entries', async () => {
        const h = openEditor(['> FirstNew', '> SecondNew', '>> - see [[FirstNew]]'], { cursor: 0 });
        recordRename('FirstOld', 'FirstNew', 'test.md');
        recordRename('SecondOld', 'SecondNew', 'test.md');
        const history = getRenameHistory();
        expect(history[0].from).toBe('SecondOld');
        expect(history[1].from).toBe('FirstOld');

        mock.queued.quickPick.push({ entry: history[1] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();

        expect(h.lines()).toEqual(['> FirstOld', '> SecondNew', '>> - see [[FirstOld]]']);
        expect(getRenameHistory()[0].from).toBe('FirstNew');
        expect(getRenameHistory()[0].to).toBe('FirstOld');
    });

    it('persists reverse rename entry to workspaceState after rename-back', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        openEditor(['> New', '>> - see [[New]]'], { cursor: 0 });
        recordRename('Old', 'New', 'test.md');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();

        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(stored[0].from).toBe('New');
        expect(stored[0].to).toBe('Old');
        expect(stored[0].file.replace(/\\/g, '/')).toBe('C:/tmp/notes.md');
    });

    it('records reverse rename using active editor fsPath even when original file differs', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        openEditor(['> New Name', '>> - item'], { cursor: 0, fileName: 'C:/tmp/other.md' });
        recordRename('Old Name', 'New Name', 'original.md');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();

        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(stored[0].from).toBe('New Name');
        expect(stored[0].to).toBe('Old Name');
        expect(stored[0].file.replace(/\\/g, '/')).toBe('C:/tmp/other.md');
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
        expect(mock.recorded.info).toContain('CL: Renamed back to "Old" - updated 1 link');
    });

    it('rename-back with no links updated shows plain renamed-back message', async () => {
        const h = openEditor(['> Alpha', '>> - plain item'], { cursor: 0 });
        mock.queued.inputBox.push('Beta');
        await onRenameSection();
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(h.lines()[0]).toBe('> Alpha');
        expect(mock.recorded.info).toContain('CL: Renamed back to "Alpha"');
        expect(mock.recorded.info.some(m => m.includes('updated') && m.includes('link'))).toBe(false);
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

    it('does not rename back when header differs by case or internal whitespace (exact match required)', async () => {
        const h = openEditor(['> Old', '>> - item'], { cursor: 0 });
        mock.queued.inputBox.push('New Name');
        await onRenameSection();
        expect(h.lines()[0]).toBe('> New Name');

        // Change header to different case/spacing; rename-back should not match
        openEditor(['> new name', '>> - item'], { cursor: 0 });
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(mock.recorded.info).toContain('CL: Could not find section "New Name" in the active file');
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

    it('compacts consecutive duplicate rename entries', () => {
        recordRename('A', 'B', 'f.md');
        recordRename('A', 'B', 'f.md');
        expect(getRenameHistory()).toHaveLength(1);
        expect(getRenameHistory()[0].from).toBe('A');
        expect(getRenameHistory()[0].to).toBe('B');
    });

    it('refreshes timestamp when compacting a consecutive duplicate rename', () => {
        const realNow = Date.now;
        Date.now = () => 1000;
        try {
            recordRename('A', 'B', 'f.md');
            Date.now = () => 2000;
            recordRename('A', 'B', 'f.md');
            expect(getRenameHistory()).toHaveLength(1);
            expect(getRenameHistory()[0].at).toBe(2000);
        } finally {
            Date.now = realNow;
        }
    });

    it('does not compact duplicate rename entries when file differs', () => {
        recordRename('A', 'B', 'one.md');
        recordRename('A', 'B', 'two.md');
        expect(getRenameHistory()).toHaveLength(2);
        expect(getRenameHistory()[0].file).toBe('two.md');
        expect(getRenameHistory()[1].file).toBe('one.md');
    });

    it('restores and persists rename history through workspaceState', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;

        initRenameHistory(ctx);
        recordRename('A', 'B', 'test.md');
        expect(getRenameHistory()).toHaveLength(1);
        expect(store.has('chevron-lists.renameHistory')).toBe(true);

        // Simulate reload: clear in-memory, re-init from same store
        clearRenameHistory();
        expect(getRenameHistory()).toHaveLength(0);
        // Re-seed store with the persisted value before clear overwrote it? clearRenameHistory persists empty array.
        // So set up fresh store with a value and init.
        store.set('chevron-lists.renameHistory', [{ from: 'X', to: 'Y', at: 1, file: 'x.md' }]);
        initRenameHistory(ctx);
        expect(getRenameHistory()).toHaveLength(1);
        expect(getRenameHistory()[0].from).toBe('X');
        expect(getRenameHistory()[0].to).toBe('Y');
    });

    it('preserves valid at/file fields exactly on init', async () => {
        const store = new Map<string, unknown>();
        store.set('chevron-lists.renameHistory', [
            { from: 'A', to: 'B', at: 123456, file: 'C:\\notes\\file.md' },
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toHaveLength(1);
        expect(getRenameHistory()[0]).toEqual({ from: 'A', to: 'B', at: 123456, file: 'C:\\notes\\file.md' });
    });

    it('shows a message when rename-back is requested without an active markdown editor', async () => {
        recordRename('Old', 'New', 'test.md');
        deactivate(); // no active editor
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(mock.recorded.info).toContain('CL: Open a markdown file to rename back');
    });

    it('rename-back is a no-op when active editor is not markdown', async () => {
        const h = openEditor(['> New', '>> - item'], { cursor: 0, languageId: 'plaintext' });
        recordRename('Old', 'New', 'test.md');
        const before = getRenameHistory().map(e => ({ ...e }));

        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();

        expect(mock.recorded.info).toContain('CL: Open a markdown file to rename back');
        expect(h.lines()).toEqual(['> New', '>> - item']);
        expect(getRenameHistory()).toEqual(before);
    });

    it('rename-back on non-markdown editor does not persist workspaceState', async () => {
        const store = new Map<string, unknown>();
        let updates = 0;
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { updates++; store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        recordRename('Old', 'New', 'test.md');
        const updatesAfterRecord = updates;
        const storedBefore = JSON.stringify(store.get('chevron-lists.renameHistory'));

        openEditor(['> New', '>> - item'], { cursor: 0, languageId: 'plaintext' });
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();

        expect(updates).toBe(updatesAfterRecord);
        expect(JSON.stringify(store.get('chevron-lists.renameHistory'))).toBe(storedBefore);
    });

    it('copies old name when there is no active markdown editor', async () => {
        recordRename('Old', 'New', 'test.md');
        deactivate(); // no active editor
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-old' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('Old');
        expect(mock.recorded.info).toContain('CL: Copied "Old"');
    });

    it('copies new name when there is no active markdown editor', async () => {
        recordRename('Old', 'New', 'test.md');
        deactivate(); // no active editor
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'copy-new' });
        await onShowRenameHistory();
        expect(mock.recorded.clipboard).toBe('New');
        expect(mock.recorded.info).toContain('CL: Copied "New"');
    });

    it('shows not-found message when selected section is missing during rename-back', async () => {
        const h = openEditor(['> Something Else', '>> - item'], { cursor: 0 });
        recordRename('Old', 'New', 'test.md');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(h.lines()).toEqual(['> Something Else', '>> - item']);
        expect(mock.recorded.info).toContain('CL: Could not find section "New" in the active file');
    });

    it('does not record a new history entry when rename-back target is not found', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        openEditor(['> Something Else', '>> - item'], { cursor: 0 });
        recordRename('Old', 'New', 'test.md');
        const before = getRenameHistory().map(e => ({ ...e }));

        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();

        expect(getRenameHistory()).toEqual(before);
        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string }>;
        expect(stored).toHaveLength(1);
        expect(stored[0].from).toBe('Old');
        expect(stored[0].to).toBe('New');
    });

    it('shows no-headers message when active file has no chevron headers during rename-back', async () => {
        const h = openEditor(['plain text', 'no headers here'], { cursor: 0 });
        recordRename('Old', 'New', 'test.md');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(h.lines()).toEqual(['plain text', 'no headers here']);
        expect(mock.recorded.info).toContain('CL: No section headers found in the active file');
    });

    it('shows no-headers message when active file is empty during rename-back', async () => {
        const h = openEditor([], { cursor: 0 });
        recordRename('Old', 'New', 'test.md');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();
        expect(h.lines()).toEqual([]);
        expect(mock.recorded.info).toContain('CL: No section headers found in the active file');
    });

    it('does not record a new history entry when rename-back finds no headers', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        openEditor(['plain text', 'no headers'], { cursor: 0 });
        recordRename('Old', 'New', 'test.md');
        const before = getRenameHistory().map(e => ({ ...e }));

        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push({ action: 'undo' });
        await onShowRenameHistory();

        expect(getRenameHistory()).toEqual(before);
        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string }>;
        expect(stored).toHaveLength(1);
        expect(stored[0].from).toBe('Old');
        expect(stored[0].to).toBe('New');
    });

    it('persists empty history when cleared', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;

        initRenameHistory(ctx);
        recordRename('A', 'B', 'test.md');
        clearRenameHistory();
        expect(getRenameHistory()).toHaveLength(0);
        expect(store.get('chevron-lists.renameHistory')).toEqual([]);
    });

    it('ignores no-op renames where from and to are identical', () => {
        recordRename('Same', 'Same', 'test.md');
        expect(getRenameHistory()).toHaveLength(0);
    });

    it('ignores malformed persisted entries on init and only considers first MAX_HISTORY stored entries', async () => {
        const store = new Map<string, unknown>();
        store.set('chevron-lists.renameHistory', [
            { from: 'A', to: 'B', at: 1, file: 'a.md' },
            { from: 123, to: 'C', at: 2, file: 'bad.md' },
            null,
            { from: 'D', to: 'E' },
            ...Array.from({ length: 25 }, (_, i) => ({ from: `F${i}`, to: `G${i}`, at: i, file: 'f.md' })),
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;

        initRenameHistory(ctx);
        const history = getRenameHistory();
        // init slices stored to MAX_HISTORY (20) before filtering malformed entries
        expect(history.length).toBe(18);
        expect(history[0].from).toBe('A');
        expect(history.some(e => e.from === 'D' && e.to === 'E')).toBe(true);
        expect(history.every(e => typeof e.from === 'string' && typeof e.to === 'string')).toBe(true);
    });

    it('ignores empty or whitespace-only rename names on record and init', async () => {
        recordRename('', 'B', 'f.md');
        recordRename('A', '', 'f.md');
        recordRename('   ', 'B', 'f.md');
        recordRename('A', '   ', 'f.md');
        expect(getRenameHistory()).toHaveLength(0);

        const store = new Map<string, unknown>();
        store.set('chevron-lists.renameHistory', [
            { from: '', to: 'B', at: 1, file: 'f.md' },
            { from: 'A', to: '  ', at: 2, file: 'f.md' },
            { from: 'Ok', to: 'Fine', at: 3, file: 'f.md' },
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toHaveLength(1);
        expect(getRenameHistory()[0].from).toBe('Ok');
    });

    it('recordRename ignores whitespace-only from or to (no persist)', async () => {
        const store = new Map<string, unknown>();
        let updates = 0;
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { updates++; store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        recordRename('   ', 'B', 'f.md');
        recordRename('A', '   ', 'f.md');
        recordRename('\t\n', 'B', 'f.md');

        expect(getRenameHistory()).toHaveLength(0);
        expect(updates).toBe(0);
        expect(store.has('chevron-lists.renameHistory')).toBe(false);
    });

    it('recordRename ignores entry when from and to are same (no persist)', async () => {
        const store = new Map<string, unknown>();
        let updates = 0;
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { updates++; store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);

        recordRename('Same', 'Same', 'f.md');

        expect(getRenameHistory()).toHaveLength(0);
        expect(updates).toBe(0);
        expect(store.has('chevron-lists.renameHistory')).toBe(false);
    });

    it('ignores recordRename when from and to are the same even if file differs', () => {
        recordRename('Same', 'Same', 'a.md');
        recordRename('Same', 'Same', 'b.md');
        expect(getRenameHistory()).toHaveLength(0);
    });

    it('recordRename treats from/to differing only by case as different names (records entry)', () => {
        recordRename('Task', 'task', 'f.md');
        const history = getRenameHistory();
        expect(history).toHaveLength(1);
        expect(history[0].from).toBe('Task');
        expect(history[0].to).toBe('task');
    });

    it('recordRename does not compact entries when from/to match only by case difference', () => {
        recordRename('Task', 'Next', 'f.md');
        recordRename('task', 'Next', 'f.md');
        const history = getRenameHistory();
        expect(history).toHaveLength(2);
        expect(history[0]).toMatchObject({ from: 'task', to: 'Next', file: 'f.md' });
        expect(history[1]).toMatchObject({ from: 'Task', to: 'Next', file: 'f.md' });
    });

    it('recordRename does not compact entries when file differs only by case', () => {
        recordRename('A', 'B', 'Notes.md');
        recordRename('A', 'B', 'notes.md');
        const history = getRenameHistory();
        expect(history).toHaveLength(2);
        expect(history[0]).toMatchObject({ from: 'A', to: 'B', file: 'notes.md' });
        expect(history[1]).toMatchObject({ from: 'A', to: 'B', file: 'Notes.md' });
    });

    it('returns rename history in newest-first order', () => {
        recordRename('A', 'B', 'f.md');
        recordRename('C', 'D', 'f.md');
        const history = getRenameHistory();
        expect(history).toHaveLength(2);
        expect(history[0].from).toBe('C');
        expect(history[0].to).toBe('D');
        expect(history[1].from).toBe('A');
        expect(history[1].to).toBe('B');
    });

    it('caps rename history at MAX_HISTORY entries', () => {
        for (let i = 0; i < 25; i++) {
            recordRename(`From${i}`, `To${i}`, `f${i}.md`);
        }
        const history = getRenameHistory();
        expect(history).toHaveLength(20);
        expect(history[0]).toMatchObject({ from: 'From24', to: 'To24', file: 'f24.md' });
        expect(history[19]).toMatchObject({ from: 'From5', to: 'To5', file: 'f5.md' });
    });

    it('defaults missing/non-number at and missing/non-string file on init', async () => {
        const realNow = Date.now;
        Date.now = () => 7777;
        try {
            const store = new Map<string, unknown>();
            store.set('chevron-lists.renameHistory', [
                { from: 'A', to: 'B', at: 'bad', file: 123 },
                { from: 'C', to: 'D' } as unknown as { from: string; to: string; at: number; file: string },
            ]);
            const ctx = {
                workspaceState: {
                    get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                    update: async (key: string, value: unknown) => { store.set(key, value); },
                },
            } as unknown as vscode.ExtensionContext;
            initRenameHistory(ctx);
            expect(getRenameHistory()).toEqual([
                { from: 'A', to: 'B', at: 7777, file: '' },
                { from: 'C', to: 'D', at: 7777, file: '' },
            ]);
        } finally {
            Date.now = realNow;
        }
    });

    it('yields empty history when stored array is empty', async () => {
        const store = new Map<string, unknown>();
        store.set('chevron-lists.renameHistory', []);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([]);
    });

    it('caps stored rename history at MAX_HISTORY on init', async () => {
        const store = new Map<string, unknown>();
        const entries = Array.from({ length: 25 }, (_, i) => ({ from: `F${i}`, to: `T${i}`, at: i + 1, file: `f${i}.md` }));
        store.set('chevron-lists.renameHistory', entries);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        const history = getRenameHistory();
        expect(history).toHaveLength(20);
        expect(history[0]).toEqual({ from: 'F0', to: 'T0', at: 1, file: 'f0.md' });
        expect(history[19]).toEqual({ from: 'F19', to: 'T19', at: 20, file: 'f19.md' });
    });

    it('drops null and primitive stored entries on init', async () => {
        const store = new Map<string, unknown>();
        store.set('chevron-lists.renameHistory', [
            null,
            42,
            'bad',
            true,
            { from: 'Ok', to: 'Fine', at: 3, file: 'f.md' },
        ]);
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toEqual([{ from: 'Ok', to: 'Fine', at: 3, file: 'f.md' }]);
    });

    it('persists empty array to workspaceState when history is cleared', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        recordRename('A', 'B', 'f.md');
        expect(getRenameHistory()).toHaveLength(1);
        clearRenameHistory();
        expect(getRenameHistory()).toHaveLength(0);
        expect(store.get('chevron-lists.renameHistory')).toEqual([]);
    });

    it('recordRename after clear then init preserves only persisted empty state', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        recordRename('Old', 'New', 'test.md');
        expect(getRenameHistory()).toHaveLength(1);

        clearRenameHistory();
        expect(store.get('chevron-lists.renameHistory')).toEqual([]);

        // Simulate reload: init should read the persisted empty state.
        initRenameHistory(ctx);
        expect(getRenameHistory()).toHaveLength(0);
        expect(store.get('chevron-lists.renameHistory')).toEqual([]);
    });

    it('clearRenameHistory is idempotent on already-empty history', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        expect(getRenameHistory()).toHaveLength(0);
        clearRenameHistory();
        expect(getRenameHistory()).toHaveLength(0);
        expect(store.get('chevron-lists.renameHistory')).toEqual([]);
    });

    it('onShowRenameHistory action picker shows undo/copy-old/copy-new labels', async () => {
        openEditor(['> S'], { cursor: 0 });
        recordRename('Old Name', 'New Name', 'test.md');
        mock.queued.quickPick.push({ entry: getRenameHistory()[0] });
        mock.queued.quickPick.push(undefined); // cancel action picker

        await onShowRenameHistory();

        expect(mock.recorded.quickPickCalls).toHaveLength(2);
        const actionCall = mock.recorded.quickPickCalls[1];
        const items = actionCall.items as Array<{ label: string; description: string; action: string }>;
        expect(items.map(i => i.action)).toEqual(['undo', 'copy-old', 'copy-new']);
        expect(items[0].label).toContain('Rename back');
        expect(items[0].description).toContain('Old Name');
        expect(items[1].label).toContain('Copy old name');
        expect(items[1].description).toBe('Old Name');
        expect(items[2].label).toContain('Copy new name');
        expect(items[2].description).toBe('New Name');
        expect((actionCall.options as { placeHolder?: string }).placeHolder).toBe('Old Name -> New Name');
    });

    it('recordRename after init with preloaded entries prepends and persists correctly', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        store.set('chevron-lists.renameHistory', [
            { from: 'Older', to: 'Old', at: 100, file: 'old.md' },
            { from: 'Oldest', to: 'OlderStill', at: 50, file: 'oldest.md' },
        ]);
        initRenameHistory(ctx);
        expect(getRenameHistory()).toHaveLength(2);

        recordRename('New', 'Newest', 'new.md');

        const history = getRenameHistory();
        expect(history).toHaveLength(3);
        expect(history[0]).toMatchObject({ from: 'New', to: 'Newest', file: 'new.md' });
        expect(typeof history[0].at).toBe('number');
        expect(history[1]).toMatchObject({ from: 'Older', to: 'Old', at: 100, file: 'old.md' });
        expect(history[2]).toMatchObject({ from: 'Oldest', to: 'OlderStill', at: 50, file: 'oldest.md' });

        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; at: number; file: string }>;
        expect(stored).toHaveLength(3);
        expect(stored[0].from).toBe('New');
        expect(stored[0].to).toBe('Newest');
        expect(stored[0].file).toBe('new.md');
        expect(stored[1]).toEqual({ from: 'Older', to: 'Old', at: 100, file: 'old.md' });
        expect(stored[2]).toEqual({ from: 'Oldest', to: 'OlderStill', at: 50, file: 'oldest.md' });
    });

    it('clearRenameHistory followed by recordRename persists only the new entry', async () => {
        const store = new Map<string, unknown>();
        const ctx = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (store.has(key) ? store.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { store.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        initRenameHistory(ctx);
        recordRename('Old1', 'New1', 'a.md');
        recordRename('Old2', 'New2', 'b.md');
        expect(getRenameHistory()).toHaveLength(2);

        clearRenameHistory();
        expect(getRenameHistory()).toHaveLength(0);
        expect(store.get('chevron-lists.renameHistory')).toEqual([]);

        recordRename('Fresh', 'Start', 'c.md');
        expect(getRenameHistory()).toHaveLength(1);
        expect(getRenameHistory()[0]).toMatchObject({ from: 'Fresh', to: 'Start', file: 'c.md' });
        const stored = store.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(stored).toHaveLength(1);
        expect(stored[0].from).toBe('Fresh');
        expect(stored[0].to).toBe('Start');
        expect(stored[0].file).toBe('c.md');
    });

    it('initRenameHistory called twice uses the second context for subsequent persistence', async () => {
        const storeA = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [{ from: 'A', to: 'B', at: 1, file: 'a.md' }]],
        ]);
        const ctxA = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (storeA.has(key) ? storeA.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { storeA.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        const storeB = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [{ from: 'C', to: 'D', at: 2, file: 'b.md' }]],
        ]);
        const ctxB = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (storeB.has(key) ? storeB.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { storeB.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;

        initRenameHistory(ctxA);
        recordRename('First', 'Done', 'a.md');
        const aStoredAfterFirst = storeA.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(aStoredAfterFirst[0]).toMatchObject({ from: 'First', to: 'Done', file: 'a.md' });

        initRenameHistory(ctxB);
        recordRename('Second', 'Action', 'b.md');

        const bStored = storeB.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(bStored).toHaveLength(2); // preloaded C->D plus new Second->Action
        expect(bStored[0]).toMatchObject({ from: 'Second', to: 'Action', file: 'b.md' });
        expect(bStored[1]).toMatchObject({ from: 'C', to: 'D', at: 2, file: 'b.md' });

        // First context should not receive the second context's record
        const aStoredAfterSecond = storeA.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(aStoredAfterSecond[0]).toMatchObject({ from: 'First', to: 'Done', file: 'a.md' });
        expect(aStoredAfterSecond.find(e => e.from === 'Second')).toBeUndefined();
    });

    it('recordRename after second init persists to the second store', async () => {
        const storeA = new Map<string, unknown>([
            ['chevron-lists.renameHistory', [{ from: 'A', to: 'B', at: 1, file: 'a.md' }]],
        ]);
        const ctxA = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (storeA.has(key) ? storeA.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { storeA.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        const storeB = new Map<string, unknown>([]);
        const ctxB = {
            workspaceState: {
                get: <T>(key: string, defaultValue: T): T => (storeB.has(key) ? storeB.get(key) as T : defaultValue),
                update: async (key: string, value: unknown) => { storeB.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;

        initRenameHistory(ctxA);
        recordRename('First', 'Done', 'a.md');

        initRenameHistory(ctxB);
        expect(getRenameHistory()).toHaveLength(0);

        recordRename('Second', 'Action', 'b.md');
        expect(getRenameHistory()).toHaveLength(1);
        expect(getRenameHistory()[0]).toMatchObject({ from: 'Second', to: 'Action', file: 'b.md' });

        const bStored = storeB.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(bStored).toHaveLength(1);
        expect(bStored[0]).toMatchObject({ from: 'Second', to: 'Action', file: 'b.md' });

        const aStored = storeA.get('chevron-lists.renameHistory') as Array<{ from: string; to: string; file: string }>;
        expect(aStored[0]).toMatchObject({ from: 'First', to: 'Done', file: 'a.md' });
        expect(aStored.find(e => e.from === 'Second')).toBeUndefined();
    });

});
