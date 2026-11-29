## Overview

| What | How | State and events |
| :--- | :--- | :--- |
| Detail rows | `monaGridDetailTemplate` inside `mona-grid` | `[(expandedKeys)]` on the grid |
| Row reordering | `monaGridRowReorderable` | `rowReorder` with the reordered data |
| Row drag and drop | `monaGridRowDragDrop`, and `rowDropEffect` for rows that take drops | `rowDrop`, `rowDragStart`, `rowDragEnd` |
| Row activation | A double-click on a data row, or `Enter` on one of its cells | `rowActivate` on the grid |
| Row classes | `rowClass` on the grid | — |
| Row height | Cell templates and editors | — |

Detail rows and row reordering both identify rows by the grid's `rowKey`, so set it.

**Use something else when:**

- The detail is a hierarchy of rows like its parent's. Group the rows instead, see [Grouping & Aggregates](/components/grid-grouping).
- The order is a value people choose, such as a priority. Make it a column and sort by it, see [Sorting & Filtering](/components/grid-sorting-filtering).

## Import & Quick Start

```typescript
import {
    GridColumnComponent,
    GridComponent,
    GridDetailTemplateDirective,
    GridRowReorderableDirective,
    type RowReorderEvent
} from "@nanahoshi/mona-ui/grid";
```

```html
<mona-grid aria-label="Products" rowKey="id" [data]="products()" monaGridRowReorderable (rowReorder)="onRowReorder($event)">
    <mona-grid-column field="name" title="Name"></mona-grid-column>
    <ng-template monaGridDetailTemplate let-product>
        <p class="p-3">{{ product.description }}</p>
    </ng-template>
</mona-grid>
```

```typescript
protected onRowReorder(event: RowReorderEvent<Product>): void {
    this.products.set([...event.reorderedData]);
}
```

## Examples

### Detail Rows and Row Reordering

```example
grid-rows/master-detail
```

Task 2 starts expanded, because its key is in `expandedKeys`. Drag a row's handle, or press `Alt+ArrowDown` on it, to move it; the example keeps the new order by setting its data to `reorderedData`.

### Restricting Which Rows Move

An options object can keep some rows in place and name the handles after their row:

```html
<mona-grid
    [data]="products()"
    rowKey="id"
    [monaGridRowReorderable]="{ enabled: true, canReorder: canReorderProduct, rowAriaLabel: productLabel }"
    (rowReorder)="onRowReorder($event)">
</mona-grid>
```

```typescript
protected readonly canReorderProduct = (row: Record<PropertyKey, unknown>): boolean => row["status"] !== "archived";
protected readonly productLabel = (row: Record<PropertyKey, unknown>): string => `Move ${String(row["name"])}`;
```

A row that can't move shows a disabled handle.

### Opening Rows

`rowActivate` reports a data row the user opens, the way a file list opens an item: a double-click on the row, or `Enter` on one of its cells. It carries the row's item from `data` as `rowData`, the same object, and the double-click or key press as `originalEvent`, so a modified one such as `Alt+Enter` can do something else.

```html
<mona-grid aria-label="Files" rowKey="path" [data]="files()" (rowActivate)="onRowActivate($event)">
    <mona-grid-column field="name" title="Name"></mona-grid-column>
    <mona-grid-column field="modified" title="Date modified" type="date"></mona-grid-column>
</mona-grid>
```

```typescript
protected onRowActivate(event: GridRowActivateEvent<FileEntry>): void {
    if (event.originalEvent instanceof KeyboardEvent && event.originalEvent.altKey) {
        this.showProperties(event.rowData);
        return;
    }
    this.open(event.rowData);
}
```

Import `type GridRowActivateEvent` from `@nanahoshi/mona-ui/grid`. The grid reports every activation without a directive, with `monaGridVirtualScroll` too; which keys and clicks count is under [Row activation](#row-activation).

### Dragging Rows onto Folders

```example
grid-rows/drag-drop
```

`monaGridRowDragDrop` lets users drag rows with the mouse or a pen. A drag takes the selected rows, in the order shown: pressing a selected row keeps the selection, and dragging one that isn't selected selects it first, as in a file explorer. `rowDropEffect` makes rows drop targets. It returns what a drop on a row would do, from the drag and the row's item, or `null` for a row that isn't a target, so that a drag over it goes to a `monaDropTarget` around the grid. `rowDrop` emits a drop with the row's item as `target`, and the app applies it.

Here, folders take the entries dragged onto them, and so do the crumbs of the path, except the current folder's. Double-click a folder, or press `Enter` on it, to open it.

```html
<mona-grid
    rowKey="id"
    [data]="entries()"
    [monaGridSelectable]="{ mode: 'multiple', selectOnRowClick: true }"
    [rowDropEffect]="rowEffect"
    monaGridRowDragDrop
    (rowDrop)="onRowDrop($event)">
    <mona-grid-column field="name" title="Name"></mona-grid-column>
</mona-grid>
```

```typescript
protected readonly rowEffect = (drag: DragInfo, entry: Entry): DropEffect | null =>
    !entry.folder ? null : (drag.data as Entry[]).includes(entry) ? "none" : "move";
```

Import `GridRowDragDropDirective` from `@nanahoshi/mona-ui/grid`, and `type DragInfo` and `type DropEffect` from `@nanahoshi/mona-ui/drag-drop`. `[monaGridRowDragDrop]="false"` leaves rows as drop targets that can't be dragged. `rowSecondaryDrag` lets the secondary button drag rows too, as the right button does in a file explorer, whose drop asks what to do: see [The secondary button](/components/drag-drop#the-secondary-button). A `monaDragPreview` template inside `mona-grid` follows the pointer, with the dragged items as its implicit value. Effects, keys and previews are on [Drag and Drop](/components/drag-drop).

### Row Classes

`rowClass` returns classes for each data row from its item, such as a muted row for a cancelled order:

```html
<mona-grid [data]="orders()" [rowClass]="orderRowClass"></mona-grid>
```

```typescript
protected readonly orderRowClass = (order: Order): string | null => (order.cancelled ? "opacity-60" : null);
```

It can return a string, an array of strings, or `null` for none. Use it for emphasis, not to carry information: the row's text must say the same thing.

### Rows That Fit Their Content

Ordinary rows fit their cell templates and editors. Short text stays compact with a 36px minimum under the default spacing scale, and default cell text still truncates horizontally. Avatars, stacked labels, and custom editors can make a row taller without setting a row height. Selection controls, detail toggles, command buttons, and locked cells align within the resulting row.

```html
<mona-grid [data]="users()">
    <mona-grid-column field="name" title="User">
        <ng-template monaGridCellTemplate let-user>
            <div class="flex items-center gap-3">
                <mona-avatar
                    [label]="user.initials"
                    [width]="48"
                    [height]="48"
                    labelColor="white"
                    backgroundColor="#44607e"
                    borderRadius="50%" />
                <div>
                    <div>{{ user.name }}</div>
                    <div>{{ user.email }}</div>
                </div>
            </div>
        </ng-template>
    </mona-grid-column>
</mona-grid>
```

Import `GridCellTemplateDirective` from `@nanahoshi/mona-ui/grid` and `AvatarComponent` from `@nanahoshi/mona-ui/avatar` alongside the Grid and column components. Virtual rows are different: they all have one height, see [Server Binding & Virtualization](/components/grid-server).

## Behavior

### Detail rows

The detail toggle sits in its own column at the start of the grid. `expandedKeys` holds the `rowKey` values of the expanded rows, or the data items when the grid has no `rowKey`; `expandedKeysChange` reports the rows people open and close. Detail rows aren't supported with `monaGridVirtualScroll`, whose rows share one height: the grid ignores the template there and warns in development mode. While detail rows exist, `aria-rowcount` is `-1`, since the grid can't know how many rows the details add.

### Row activation

Only data rows activate: header, group, group footer, add and detail rows don't. `Enter` keeps every meaning it already had, and activates the row only from a cell where it has none:

1. On the detail toggle, it opens or closes the detail row.
2. On an editable cell, it starts the edit, and with row editing (`mode: "row"`) so does any data cell. In cell mode a double-click on an editable cell edits it too, and doesn't activate the row even when the `edit` event is prevented.
3. On a cell with controls, such as a button in a cell template, it moves into them.
4. On any other cell of the row, it activates the row.

A double-click on a control inside a cell (a button, link, field, label or editable text) is the control's, and so is one whose default a handler already prevented, such as `(dblclick)="$event.preventDefault()"` in a cell template. Nothing activates while an edit is open. A double-click starts with two clicks, so with `monaGridSelectable` and `selectOnRowClick` the row is selected as usual, then activated.

### Row reordering

The handle sits in a column of its own, the first in the grid, and rows move only by that handle. The consumer owns the order: `rowReorder` carries the complete reordered data, and the grid never changes `data`. Row order is application data and isn't stored in `GridState`.

Row reordering works with paging (moving rows within the current page), detail rows, selection, locked columns, footers, and the add row. It's disabled while sorting, filtering, grouping, server binding, virtual scrolling, or an edit is active, because those change which row sits where; the handle then says why (the `rowReorderDisabled…` messages).

### Row drag and drop

A drag doesn't start from a cell's controls, such as a button, a field or a reorder handle, nor while an edit is open. The click that ends a drag doesn't change the selection. The row a drop would go to has the attribute `data-drop-target`, and a ring in the selection's border color over the selection background; in forced colors, a `Highlight` outline. The grid scrolls when the pointer nears its edge.

## Accessibility

A row's handle is a button named after the row (`reorderRow`, or `rowAriaLabel`), with the keyboard hint and, when it's disabled, the reason. A keyboard move is announced through a polite live region (`rowReorderMoved`). The detail toggle is a button named by the `expandDetail`/`collapseDetail` messages.

### Keyboard

| Key | Action |
| --- | --- |
| `Enter` / `Alt+ArrowDown` | On a row's detail toggle cell, expands or collapses its detail row. |
| `Enter` | On any other cell of a data row where it doesn't edit or move into the cell's controls, activates the row (`rowActivate`). |
| `Alt+ArrowUp` / `Alt+ArrowDown` | On a reorder handle, moves the row up/down one place. Focus stays on the handle, so the row can keep moving. |

The rest of the grid's keys are on [Grid Overview](/components/grid#keyboard).

Dragging rows needs a pointer. Give each drop another way to do it, such as Cut and Paste in a [context menu](/components/contextmenu), since `monaGridRowDragDrop` adds none.

### ARIA

| Attribute | When present | Value |
| --- | --- | --- |
| `aria-expanded` | On the detail toggle button | Whether the detail row is open |
| `aria-label` | On the detail toggle button | `expandDetail` / `collapseDetail` for its row |
| `aria-label` | On a row reorder handle | The row's name, the keyboard hint and, when disabled, the reason |
| `aria-rowcount` | On the tabular content region | `-1` while detail rows make the count unknown |
