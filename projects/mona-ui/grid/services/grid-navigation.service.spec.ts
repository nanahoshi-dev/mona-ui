import { TestBed } from "@angular/core/testing";
import type { Mock } from "vitest";

import { GridNavigationService, NavigationData } from "./grid-navigation.service";

const connectedElements: HTMLElement[] = [];

/** Cells are looked up only while they are in the document, as a virtual list keeps detached ones registered. */
function createElement(): HTMLTableCellElement {
    const element = document.createElement("td");
    element.focus = vi.fn();
    element.scrollIntoView = vi.fn();
    document.body.appendChild(element);
    connectedElements.push(element);
    return element;
}

function createData(
    overrides: Partial<NavigationData> & Pick<NavigationData, "rowIndex" | "colIndex">
): NavigationData {
    return {
        cellKind: "data",
        editable: false,
        element: createElement(),
        firstInRow: false,
        groupHeader: false,
        lastInRow: false,
        section: "body",
        ...overrides
    };
}

describe("GridNavigationService", () => {
    let service: GridNavigationService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [GridNavigationService]
        });
        service = TestBed.inject(GridNavigationService);
    });

    afterEach(() => {
        for (const element of connectedElements.splice(0)) {
            element.remove();
        }
    });

    it("should be created", () => {
        expect(service).toBeTruthy();
    });

    it("keeps the current cell registered when a cached owner is removed", () => {
        const cached = createData({ rowIndex: 0, colIndex: 0, rowUid: "row-1", columnId: "name" });
        const current = createData({ rowIndex: 0, colIndex: 0, rowUid: "row-1", columnId: "name" });
        const key = service.registerCell(cached);
        expect(service.registerCell(current)).toBe(key);
        service.unregisterCell(key, cached.element);
        expect(service.focusActiveCellOrFirstHeader()).toBe(true);
        expect(current.element.focus).toHaveBeenCalledTimes(1);
        expect(cached.element.focus).not.toHaveBeenCalled();
        service.unregisterCell(key, current.element);
        expect(service.focusActiveCellOrFirstHeader()).toBe(false);
    });

    describe("horizontal navigation", () => {
        it("moves focus to the next cell in the row on ArrowRight", () => {
            const first = createData({ rowIndex: 0, colIndex: 0, firstInRow: true });
            const second = createData({ rowIndex: 0, colIndex: 1, lastInRow: true });
            const firstKey = service.registerCell(first);
            service.registerCell(second);

            const moved = service.navigate(firstKey, "ArrowRight");

            expect(moved).toBe(true);
            expect(second.element.focus).toHaveBeenCalledTimes(1);
            expect(service.isFocused(firstKey)).toBe(false);
        });

        it("does not move past the last cell in the row on ArrowRight", () => {
            const only = createData({ rowIndex: 0, colIndex: 0, firstInRow: true, lastInRow: true });
            const key = service.registerCell(only);

            const moved = service.navigate(key, "ArrowRight");

            expect(moved).toBe(false);
            expect(only.element.focus).not.toHaveBeenCalled();
        });

        it("does not move before the first cell in the row on ArrowLeft", () => {
            const only = createData({ rowIndex: 0, colIndex: 0, firstInRow: true, lastInRow: true });
            const key = service.registerCell(only);

            const moved = service.navigate(key, "ArrowLeft");

            expect(moved).toBe(false);
        });

        it("skips column indices that have no registered cell in the row", () => {
            const reorder = createData({ rowIndex: -1, colIndex: 0, section: "header", firstInRow: true });
            const selection = createData({ rowIndex: -1, colIndex: 2, section: "header", lastInRow: true });
            const reorderKey = service.registerCell(reorder);
            const selectionKey = service.registerCell(selection);

            expect(service.navigate(reorderKey, "ArrowRight")).toBe(true);
            expect(selection.element.focus).toHaveBeenCalledTimes(1);
            expect(service.navigate(selectionKey, "ArrowLeft")).toBe(true);
            expect(reorder.element.focus).toHaveBeenCalledTimes(1);
        });

        it("does not navigate horizontally out of a group header row", () => {
            const groupHeader = createData({ rowIndex: 0, colIndex: 0, groupHeader: true });
            const key = service.registerCell(groupHeader);

            expect(service.navigate(key, "ArrowRight")).toBe(false);
            expect(service.navigate(key, "ArrowLeft")).toBe(false);
        });
    });

    describe("vertical navigation", () => {
        it("moves focus to the cell below on ArrowDown", () => {
            const top = createData({ rowIndex: 0, colIndex: 0, firstInRow: true, lastInRow: true });
            const bottom = createData({ rowIndex: 1, colIndex: 0, firstInRow: true, lastInRow: true });
            const topKey = service.registerCell(top);
            service.registerCell(bottom);

            const moved = service.navigate(topKey, "ArrowDown");

            expect(moved).toBe(true);
            expect(bottom.element.focus).toHaveBeenCalledTimes(1);
        });

        it("returns false when there is no row below/above", () => {
            const only = createData({ rowIndex: 0, colIndex: 0, firstInRow: true, lastInRow: true });
            const key = service.registerCell(only);

            expect(service.navigate(key, "ArrowDown")).toBe(false);
            expect(service.navigate(key, "ArrowUp")).toBe(false);
        });

        it("remembers the last non-group column when moving through a group header row", () => {
            const dataRowAbove = createData({ rowIndex: 0, colIndex: 2, firstInRow: false, lastInRow: true });
            const groupHeader = createData({ rowIndex: 1, colIndex: 0, groupHeader: true });
            const dataRowBelow = createData({ rowIndex: 2, colIndex: 2, firstInRow: false, lastInRow: true });
            // Register the column-0 cell of the below row too, since column memory falls back to it otherwise.
            const dataRowBelowCol0 = createData({ rowIndex: 2, colIndex: 0, firstInRow: true, lastInRow: false });

            const aboveKey = service.registerCell(dataRowAbove);
            const groupKey = service.registerCell(groupHeader);
            service.registerCell(dataRowBelow);
            service.registerCell(dataRowBelowCol0);

            const movedToGroup = service.navigate(aboveKey, "ArrowDown");
            expect(movedToGroup).toBe(true);
            expect(groupHeader.element.focus).toHaveBeenCalledTimes(1);

            const movedToBelow = service.navigate(groupKey, "ArrowDown");
            expect(movedToBelow).toBe(true);
            expect(dataRowBelow.element.focus).toHaveBeenCalledTimes(1);
        });
    });

    describe("row edge navigation", () => {
        it("moves to the first cell in the row on Home", () => {
            const first = createData({ rowIndex: 0, colIndex: 0, firstInRow: true });
            const middle = createData({ rowIndex: 0, colIndex: 1 });
            const last = createData({ rowIndex: 0, colIndex: 2, lastInRow: true });
            service.registerCell(first);
            const middleKey = service.registerCell(middle);
            service.registerCell(last);

            expect(service.navigate(middleKey, "Home")).toBe(true);
            expect(first.element.focus).toHaveBeenCalledTimes(1);
        });

        it("moves to the last cell in the row on End", () => {
            const first = createData({ rowIndex: 0, colIndex: 0, firstInRow: true });
            const middle = createData({ rowIndex: 0, colIndex: 1 });
            const last = createData({ rowIndex: 0, colIndex: 2, lastInRow: true });
            service.registerCell(first);
            const middleKey = service.registerCell(middle);
            service.registerCell(last);

            expect(service.navigate(middleKey, "End")).toBe(true);
            expect(last.element.focus).toHaveBeenCalledTimes(1);
        });

        it("returns false when already at the requested edge", () => {
            const first = createData({ rowIndex: 0, colIndex: 0, firstInRow: true, lastInRow: false });
            const last = createData({ rowIndex: 0, colIndex: 1, lastInRow: true });
            const firstKey = service.registerCell(first);
            service.registerCell(last);

            expect(service.navigate(firstKey, "Home")).toBe(false);
        });

        it("does not navigate to a row edge from a group header", () => {
            const groupHeader = createData({ rowIndex: 0, colIndex: 0, groupHeader: true });
            const key = service.registerCell(groupHeader);

            expect(service.navigate(key, "Home")).toBe(false);
            expect(service.navigate(key, "End")).toBe(false);
        });
    });

    describe("grid edge navigation", () => {
        it("moves to the first cell in the whole grid on CtrlHome", () => {
            const first = createData({ rowIndex: 0, colIndex: 0 });
            const last = createData({ rowIndex: 5, colIndex: 3 });
            service.registerCell(first);
            const lastKey = service.registerCell(last);

            expect(service.navigate(lastKey, "CtrlHome")).toBe(true);
            expect(first.element.focus).toHaveBeenCalledTimes(1);
        });

        it("moves to the last cell in the whole grid on CtrlEnd", () => {
            const first = createData({ rowIndex: 0, colIndex: 0 });
            const last = createData({ rowIndex: 5, colIndex: 3 });
            const firstKey = service.registerCell(first);
            service.registerCell(last);

            expect(service.navigate(firstKey, "CtrlEnd")).toBe(true);
            expect(last.element.focus).toHaveBeenCalledTimes(1);
        });

        it("returns false when the grid has no registered cells", () => {
            expect(service.navigate("missing", "CtrlHome")).toBe(false);
            expect(service.navigate("missing", "CtrlEnd")).toBe(false);
        });
    });

    describe("focus tracking", () => {
        it("focuses the first cell in the grid via focusFirstCell", () => {
            const first = createData({ rowIndex: -1, colIndex: 0, cellKind: "header", section: "header" });
            const second = createData({ rowIndex: 1, colIndex: 0 });
            service.registerCell(second);
            service.registerCell(first);

            service.focusFirstCell();

            expect(first.element.focus).toHaveBeenCalledTimes(1);
        });

        it("puts the Tab stop on the first body cell, though the header registers first", () => {
            const headerKey = service.registerCell(
                createData({ rowIndex: -1, colIndex: 0, cellKind: "header", section: "header" })
            );
            expect(service.isFocused(headerKey)).toBe(true);

            const secondKey = service.registerCell(createData({ rowIndex: 0, colIndex: 1, columnId: "b" }));
            const firstKey = service.registerCell(createData({ rowIndex: 0, colIndex: 0, columnId: "a" }));

            expect(service.isFocused(headerKey)).toBe(false);
            expect(service.isFocused(secondKey)).toBe(false);
            expect(service.isFocused(firstKey)).toBe(true);
        });

        it("keeps the Tab stop on a header when there are no rows", () => {
            const headerKey = service.registerCell(
                createData({ rowIndex: -1, colIndex: 0, cellKind: "header", section: "header" })
            );

            expect(service.isFocused(headerKey)).toBe(true);
        });

        it("leaves a cell the user picked as the Tab stop when more cells register", () => {
            const headerKey = service.registerCell(
                createData({ rowIndex: -1, colIndex: 0, cellKind: "header", section: "header" })
            );
            service.setLastFocusedCellKey(headerKey);
            service.registerCell(createData({ rowIndex: 0, colIndex: 0 }));

            expect(service.isFocused(headerKey)).toBe(true);
        });

        it("tracks the last focused cell via setLastFocusedCellKey/isFocused", () => {
            const first = createData({ rowIndex: 0, colIndex: 0 });
            const second = createData({ rowIndex: 0, colIndex: 1 });
            const firstKey = service.registerCell(first);
            const secondKey = service.registerCell(second);

            service.setLastFocusedCellKey(secondKey);

            expect(service.isFocused(firstKey)).toBe(false);
            expect(service.isFocused(secondKey)).toBe(true);
        });

        it("stops returning a cell from navigation after it is unregistered", () => {
            const first = createData({ rowIndex: 0, colIndex: 0 });
            const second = createData({ rowIndex: 0, colIndex: 1, lastInRow: true });
            const firstKey = service.registerCell(first);
            const secondKey = service.registerCell(second);

            service.unregisterCell(secondKey);

            expect(service.navigate(firstKey, "ArrowRight")).toBe(false);
        });

        it("restores the remembered cell when focus returns to the grid", () => {
            const header = createData({ rowIndex: -1, colIndex: 0, cellKind: "header", section: "header" });
            const body = createData({ rowIndex: 0, colIndex: 0, rowUid: "row-1", columnId: "name" });
            service.registerCell(header);
            const bodyKey = service.registerCell(body);
            service.setLastFocusedCellKey(bodyKey);

            const focused = service.focusActiveCellOrFirstHeader();

            expect(focused).toBe(true);
            expect(body.element.focus).toHaveBeenCalledTimes(1);
            expect(body.element.scrollIntoView).toHaveBeenCalledTimes(1);
        });

        it("falls back to the nearest registered cell when the remembered row disappears", () => {
            const first = createData({ rowIndex: 0, colIndex: 1, rowUid: "row-1", columnId: "name" });
            const second = createData({ rowIndex: 1, colIndex: 1, rowUid: "row-2", columnId: "name" });
            const firstKey = service.registerCell(first);
            service.registerCell(second);
            service.setLastFocusedCellKey(firstKey);

            service.unregisterCell(firstKey);
            const focused = service.focusActiveCellOrFirstHeader();

            expect(focused).toBe(true);
            expect(second.element.focus).toHaveBeenCalledTimes(1);
        });
    });

    describe("adjacent editable cell navigation", () => {
        function createEditableRow(rowIndex: number, rowUid: string): NavigationData[] {
            return [
                createData({
                    rowIndex,
                    colIndex: 0,
                    rowUid,
                    columnId: "name",
                    editable: true,
                    startEdit: vi.fn(),
                    firstInRow: true
                }),
                createData({
                    rowIndex,
                    colIndex: 1,
                    rowUid,
                    columnId: "amount",
                    editable: true,
                    startEdit: vi.fn(),
                    lastInRow: true
                })
            ];
        }

        it("moves to the next editable cell in the same row", () => {
            const [name, amount] = createEditableRow(0, "row-1");
            service.registerCell(name);
            service.registerCell(amount);

            expect(service.focusAdjacentEditableCell("row-1", "name", "next")).toBe(true);
            expect(amount.element.focus).toHaveBeenCalledTimes(1);
        });

        it("moves to the previous editable cell in the same row", () => {
            const [name, amount] = createEditableRow(0, "row-1");
            service.registerCell(name);
            service.registerCell(amount);

            expect(service.focusAdjacentEditableCell("row-1", "amount", "previous")).toBe(true);
            expect(name.element.focus).toHaveBeenCalledTimes(1);
        });

        it("moves from the last editable cell of a row to the first editable cell of the next row", () => {
            const [firstName, firstAmount] = createEditableRow(0, "row-1");
            const [secondName, secondAmount] = createEditableRow(1, "row-2");
            [firstName, firstAmount, secondName, secondAmount].forEach(cell => service.registerCell(cell));

            expect(service.focusAdjacentEditableCell("row-1", "amount", "next")).toBe(true);
            expect(secondName.element.focus).toHaveBeenCalledTimes(1);
        });

        it("moves from the first editable cell of a row to the last editable cell of the previous row", () => {
            const [firstName, firstAmount] = createEditableRow(0, "row-1");
            const [secondName, secondAmount] = createEditableRow(1, "row-2");
            [firstName, firstAmount, secondName, secondAmount].forEach(cell => service.registerCell(cell));

            expect(service.focusAdjacentEditableCell("row-2", "name", "previous")).toBe(true);
            expect(firstAmount.element.focus).toHaveBeenCalledTimes(1);
        });

        it("skips non-editable data cells", () => {
            const name = createData({
                rowIndex: 0,
                colIndex: 0,
                rowUid: "row-1",
                columnId: "name",
                editable: true,
                startEdit: vi.fn()
            });
            const readOnly = createData({ rowIndex: 0, colIndex: 1, rowUid: "row-1", columnId: "id" });
            const amount = createData({
                rowIndex: 0,
                colIndex: 2,
                rowUid: "row-1",
                columnId: "amount",
                editable: true,
                startEdit: vi.fn()
            });
            [name, readOnly, amount].forEach(cell => service.registerCell(cell));

            expect(service.focusAdjacentEditableCell("row-1", "name", "next")).toBe(true);
            expect(readOnly.element.focus).not.toHaveBeenCalled();
            expect(amount.element.focus).toHaveBeenCalledTimes(1);
        });

        it("skips command and structural cells", () => {
            const name = createData({
                rowIndex: 0,
                colIndex: 0,
                rowUid: "row-1",
                columnId: "name",
                editable: true,
                startEdit: vi.fn()
            });
            const detail = createData({
                rowIndex: 0,
                colIndex: 1,
                rowUid: "row-1",
                columnId: "detail",
                cellKind: "detail",
                editable: true,
                startEdit: vi.fn()
            });
            const command = createData({
                rowIndex: 0,
                colIndex: 2,
                rowUid: "row-1",
                columnId: "commands",
                cellKind: "command",
                editable: true,
                startEdit: vi.fn()
            });
            const nextRowName = createData({
                rowIndex: 1,
                colIndex: 0,
                rowUid: "row-2",
                columnId: "name",
                editable: true,
                startEdit: vi.fn()
            });
            [name, detail, command, nextRowName].forEach(cell => service.registerCell(cell));

            expect(service.focusAdjacentEditableCell("row-1", "name", "next")).toBe(true);
            expect(detail.element.focus).not.toHaveBeenCalled();
            expect(command.element.focus).not.toHaveBeenCalled();
            expect(nextRowName.element.focus).toHaveBeenCalledTimes(1);
        });

        it("returns false after the last editable cell without wrapping", () => {
            const [name, amount] = createEditableRow(0, "row-1");
            service.registerCell(name);
            service.registerCell(amount);

            expect(service.focusAdjacentEditableCell("row-1", "amount", "next")).toBe(false);
            expect(name.element.focus).not.toHaveBeenCalled();
        });

        it("returns false before the first editable cell without wrapping", () => {
            const [name, amount] = createEditableRow(0, "row-1");
            service.registerCell(name);
            service.registerCell(amount);

            expect(service.focusAdjacentEditableCell("row-1", "name", "previous")).toBe(false);
            expect(amount.element.focus).not.toHaveBeenCalled();
        });

        it("returns false when the source cell is not a registered editable cell", () => {
            const [name, amount] = createEditableRow(0, "row-1");
            service.registerCell(name);
            service.registerCell(amount);

            expect(service.focusAdjacentEditableCell("row-9", "name", "next")).toBe(false);
        });

        it("ignores add-row cells", () => {
            const addCell = createData({
                rowIndex: -1,
                colIndex: 0,
                rowUid: "add-row",
                columnId: "name",
                section: "add",
                editable: true,
                startEdit: vi.fn()
            });
            const [name, amount] = createEditableRow(0, "row-1");
            [addCell, name, amount].forEach(cell => service.registerCell(cell));

            expect(service.focusAdjacentEditableCell("row-1", "name", "previous")).toBe(false);
            expect(addCell.element.focus).not.toHaveBeenCalled();
        });

        it("invokes the destination startEdit callback", () => {
            const [name, amount] = createEditableRow(0, "row-1");
            service.registerCell(name);
            service.registerCell(amount);

            service.focusAdjacentEditableCell("row-1", "name", "next");

            expect(amount.startEdit).toHaveBeenCalledTimes(1);
            expect(name.startEdit).not.toHaveBeenCalled();
        });
    });

    it("returns false for an unknown navigation key", () => {
        const first = createData({ rowIndex: 0, colIndex: 0 });
        const key = service.registerCell(first);

        expect(service.navigate(key, "Escape")).toBe(false);
    });

    describe("sections (GK7)", () => {
        it("moves down through the header, the filter row, the add row and the body, and back up", () => {
            const header = createData({ rowIndex: -1, colIndex: 0, columnId: "name", section: "header" });
            const filter = createData({ rowIndex: -1, colIndex: 0, columnId: "name", section: "filter" });
            const add = createData({ rowIndex: -1, colIndex: 0, columnId: "name", section: "add" });
            const body = createData({ rowIndex: 0, colIndex: 0, columnId: "name", rowUid: "row-1" });
            const [headerKey, filterKey, addKey, bodyKey] = [header, filter, add, body].map(cell =>
                service.registerCell(cell)
            );

            expect(service.navigate(headerKey, "ArrowDown")).toBe(true);
            expect(service.isFocused(filterKey)).toBe(true);
            expect(service.navigate(filterKey, "ArrowDown")).toBe(true);
            expect(service.isFocused(addKey)).toBe(true);
            expect(service.navigate(addKey, "ArrowDown")).toBe(true);
            expect(service.isFocused(bodyKey)).toBe(true);
            expect(service.navigate(bodyKey, "ArrowUp")).toBe(true);
            expect(service.isFocused(addKey)).toBe(true);
            expect(service.navigate(addKey, "ArrowUp")).toBe(true);
            expect(service.isFocused(filterKey)).toBe(true);
        });
    });

    describe("detached cells (GK6)", () => {
        it("skips cells that a virtual list has detached", () => {
            const first = createData({ rowIndex: 0, colIndex: 0, rowUid: "row-1", columnId: "name" });
            const detached = createData({ rowIndex: 1, colIndex: 0, rowUid: "row-2", columnId: "name" });
            const third = createData({ rowIndex: 2, colIndex: 0, rowUid: "row-3", columnId: "name" });
            const firstKey = service.registerCell(first);
            service.registerCell(detached);
            const thirdKey = service.registerCell(third);
            detached.element.remove();

            expect(service.navigate(firstKey, "ArrowDown")).toBe(true);
            expect(service.isFocused(thirdKey)).toBe(true);
            expect(detached.element.focus).not.toHaveBeenCalled();
        });
    });

    describe("page navigation (GK6)", () => {
        function registerRows(count: number): string[] {
            return Array.from({ length: count }, (_, rowIndex) =>
                service.registerCell(createData({ rowIndex, colIndex: 0, rowUid: `row-${rowIndex}`, columnId: "name" }))
            );
        }

        it("moves by a page of rows, and stops at the first and last rows", () => {
            const keys = registerRows(25);

            // Cells without a measured height move by ten rows.
            expect(service.navigate(keys[0], "PageDown")).toBe(true);
            expect(service.isFocused(keys[10])).toBe(true);
            expect(service.navigate(keys[20], "PageDown")).toBe(true);
            expect(service.isFocused(keys[24])).toBe(true);
            expect(service.navigate(keys[24], "PageDown")).toBe(false);
            expect(service.navigate(keys[5], "PageUp")).toBe(true);
            expect(service.isFocused(keys[0])).toBe(true);
        });

        it("doesn't page from the header", () => {
            registerRows(3);
            const header = service.registerCell(
                createData({ rowIndex: -1, colIndex: 0, columnId: "name", section: "header" })
            );
            expect(service.navigate(header, "PageDown")).toBe(false);
        });
    });

    describe("virtual rows (GK6)", () => {
        it("scrolls to a row that isn't drawn and focuses it once it registers", async () => {
            const scrollToRow = vi.fn();
            service.setRowScroller({
                indexOfGroup: () => -1,
                indexOfRow: () => -1,
                isNavigableRow: () => true,
                rowCount: () => 1000,
                scrollToRow
            });
            const first = service.registerCell(
                createData({ rowIndex: 0, colIndex: 0, rowUid: "row-0", columnId: "name", firstInRow: true })
            );

            expect(service.navigate(first, "CtrlEnd")).toBe(true);
            expect(scrollToRow).toHaveBeenCalledWith(999);

            const last = createData({ rowIndex: 999, colIndex: 1, rowUid: "row-999", columnId: "name" });
            const lastKey = service.registerCell(last);
            await Promise.resolve();
            expect(last.element.focus).toHaveBeenCalled();
            expect(service.isFocused(lastKey)).toBe(true);
        });

        it("moves by index past rows that aren't drawn, skipping rows that can't take focus", () => {
            const scrollToRow = vi.fn();
            service.setRowScroller({
                indexOfGroup: () => -1,
                indexOfRow: () => -1,
                isNavigableRow: index => index !== 1,
                rowCount: () => 10,
                scrollToRow
            });
            const first = service.registerCell(createData({ rowIndex: 0, colIndex: 0, rowUid: "row-0" }));

            expect(service.navigate(first, "ArrowDown")).toBe(true);
            expect(scrollToRow).toHaveBeenCalledWith(2);
        });

        it("brings focus back to a cell whose row was scrolled out and drawn again", async () => {
            const original = createData({ rowIndex: 40, colIndex: 0, rowUid: "row-40", columnId: "name" });
            original.element.focus = HTMLElement.prototype.focus;
            original.element.tabIndex = 0;
            const key = service.registerCell(original);
            original.element.focus();
            service.setLastFocusedCellKey(key);

            // The list detaches the row's view: focus falls to the body.
            original.element.remove();
            service.restoreLostFocus();
            expect(document.activeElement).toBe(document.body);

            const redrawn = createData({ rowIndex: 40, colIndex: 0, rowUid: "row-40", columnId: "name" });
            redrawn.element.focus = HTMLElement.prototype.focus;
            redrawn.element.tabIndex = -1;
            service.registerCell(redrawn);
            await Promise.resolve();
            expect(document.activeElement).toBe(redrawn.element);
        });
    });

    describe("holding the focus for a row scrolled out", () => {
        let grid: HTMLDivElement;
        let rows: string[];
        let scroller: HTMLDivElement;
        let scrollToRow: Mock<(rowIndex: number) => void>;

        /** A cell that takes the focus for real, as the cells the browser focuses. */
        function createFocusableData(rowIndex: number): NavigationData {
            const data = createData({ rowIndex, colIndex: 0, rowUid: `row-${rowIndex}`, columnId: "name" });
            data.element.focus = HTMLElement.prototype.focus;
            data.element.tabIndex = -1;
            return data;
        }

        /** Focuses a cell, as a click or a key does. */
        function focusCell(data: NavigationData): string {
            const key = service.registerCell(data);
            data.element.focus();
            service.setLastFocusedCellKey(key);
            return key;
        }

        /** Scrolls a cell's row out as Chromium does: it blurs the cell as it removes it, and the page has the focus. */
        function scrollOut(data: NavigationData, key: string): void {
            data.element.blur();
            service.notifyCellBlur(key);
            data.element.remove();
        }

        function press(target: HTMLElement, key: string): KeyboardEvent {
            const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key });
            target.dispatchEvent(event);
            return event;
        }

        beforeEach(() => {
            grid = document.createElement("div");
            grid.setAttribute("role", "grid");
            grid.addEventListener("keydown", event => service.handleHeldKeydown(event));
            scroller = document.createElement("div");
            grid.appendChild(scroller);
            document.body.appendChild(grid);
            connectedElements.push(grid);
            rows = Array.from({ length: 100 }, (_, index) => `row-${index}`);
            scrollToRow = vi.fn<(rowIndex: number) => void>();
            service.setViewport({
                gridElement: () => grid,
                scrollElement: () => scroller,
                stickyInset: () => ({ end: 0, start: 0 })
            });
            service.setRowScroller({
                indexOfGroup: () => -1,
                indexOfRow: rowUid => rows.indexOf(rowUid),
                isNavigableRow: () => true,
                rowCount: () => rows.length,
                scrollToRow
            });
        });

        it("gives the focus and the Tab stop to the grid when the focused cell's row scrolls out", async () => {
            const focused = createFocusableData(40);
            const key = focusCell(focused);
            scrollOut(focused, key);
            // The rows drawn for the scroll register before the browser's blur is followed up.
            const drawn = service.registerCell(createFocusableData(60));
            await Promise.resolve();

            expect(document.activeElement).toBe(grid);
            expect(grid.getAttribute("tabindex")).toBe("0");
            expect(service.holdsFocus()).toBe(true);
            expect(service.isFocused(drawn)).toBe(false);
        });

        it("holds the focus too where removing the cell doesn't blur it, before the rows drawn take the Tab stop", () => {
            const focused = createFocusableData(40);
            focusCell(focused);
            focused.element.remove();
            const drawn = service.registerCell(createFocusableData(60));

            expect(document.activeElement).toBe(grid);
            expect(service.isFocused(drawn)).toBe(false);
        });

        it("gives the focus back to the cell when its row is drawn again, and the grid its Tab stop", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            await Promise.resolve();

            const redrawn = createFocusableData(40);
            const key = service.registerCell(redrawn);
            await Promise.resolve();

            expect(document.activeElement).toBe(redrawn.element);
            expect(service.isFocused(key)).toBe(true);
            expect(grid.hasAttribute("tabindex")).toBe(false);
            expect(service.holdsFocus()).toBe(false);
        });

        it("brings the row back for a key the cell acts on, and presses it there", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            await Promise.resolve();

            const down = press(grid, "ArrowDown");
            const space = press(grid, " ");
            expect(down.defaultPrevented).toBe(true);
            expect(space.defaultPrevented).toBe(true);
            expect(scrollToRow).toHaveBeenCalledTimes(1);
            expect(scrollToRow).toHaveBeenCalledWith(40);

            const redrawn = createFocusableData(40);
            const pressed: string[] = [];
            redrawn.element.addEventListener("keydown", event => pressed.push(event.key));
            service.registerCell(redrawn);
            await Promise.resolve();

            expect(document.activeElement).toBe(redrawn.element);
            expect(pressed).toEqual(["ArrowDown", " "]);
        });

        it("gives the keys to the nearest cell drawn when the row has gone meanwhile", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            const drawn = createFocusableData(60);
            service.registerCell(drawn);
            await Promise.resolve();
            rows = rows.filter(row => row !== "row-40");

            const pressed: string[] = [];
            drawn.element.addEventListener("keydown", event => pressed.push(event.key));
            press(grid, "Enter");

            expect(document.activeElement).toBe(drawn.element);
            expect(pressed).toEqual(["Enter"]);
        });

        it("lets other keys, such as letters, go on from the grid", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            await Promise.resolve();

            const letter = press(grid, "a");
            expect(letter.defaultPrevented).toBe(false);
            expect(scrollToRow).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(grid);
        });

        it("keeps the Tab stop while the focus is away, and gives it to the cell, not the focus, when its row is back", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            await Promise.resolve();
            const outside = document.createElement("button");
            document.body.appendChild(outside);
            connectedElements.push(outside);
            outside.focus();
            service.restoreLostFocus();
            expect(grid.getAttribute("tabindex")).toBe("0");

            const redrawn = createFocusableData(40);
            const key = service.registerCell(redrawn);
            await Promise.resolve();

            expect(document.activeElement).toBe(outside);
            expect(service.isFocused(key)).toBe(true);
            expect(grid.hasAttribute("tabindex")).toBe(false);
        });

        it("keeps the focus where a press on the body's empty space would drop it", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            await Promise.resolve();
            const empty = document.createElement("div");
            grid.appendChild(empty);

            const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
            empty.addEventListener("mousedown", event => service.keepFocusOnPress(event));
            empty.dispatchEvent(mousedown);

            expect(mousedown.defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(grid);
        });

        it("lets Tab leave the grid past the scroller, which is out of the Tab order only while the browser moves the focus", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            await Promise.resolve();

            const tab = press(grid, "Tab");
            expect(tab.defaultPrevented).toBe(false);
            expect(scroller.getAttribute("tabindex")).toBe("-1");

            await new Promise(resolve => setTimeout(resolve));
            expect(scroller.hasAttribute("tabindex")).toBe(false);
        });

        it("gives the focus to the grid when Shift+Tab back into it stops on the scroller", async () => {
            const focused = createFocusableData(40);
            scrollOut(focused, focusCell(focused));
            await Promise.resolve();
            const outside = document.createElement("button");
            document.body.appendChild(outside);
            connectedElements.push(outside);
            outside.focus();

            service.notifyFocusIn(scroller);

            expect(document.activeElement).toBe(grid);
            expect(service.holdsFocus()).toBe(true);
        });

        it("doesn't hold the focus for a row gone from the data, or a cell that lost the focus to the page", async () => {
            const deleted = createFocusableData(40);
            const deletedKey = focusCell(deleted);
            rows = rows.filter(row => row !== "row-40");
            scrollOut(deleted, deletedKey);
            await Promise.resolve();
            expect(document.activeElement).toBe(document.body);
            expect(grid.hasAttribute("tabindex")).toBe(false);

            const kept = createFocusableData(41);
            const keptKey = focusCell(kept);
            kept.element.blur();
            service.notifyCellBlur(keptKey);
            await Promise.resolve();
            expect(document.activeElement).toBe(document.body);
            expect(service.holdsFocus()).toBe(false);
        });
    });
});
