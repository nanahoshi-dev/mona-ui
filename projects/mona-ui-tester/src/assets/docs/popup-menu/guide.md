## Overview

Use `PopupMenuComponent` when the element that opens the menu is yours: it doesn't render a trigger, it attaches to one.

**Use a closely related Mona UI component instead when:**

- You just want a button with a menu: use `DropdownButtonComponent`, or `SplitButtonComponent` if one action is the main one. Both set up the button's ARIA for you.
- The menu opens on right-click: use `ContextMenuComponent`, which also handles the `ContextMenu` key and `Shift+F10`.
- You need a persistent application menu bar: use `MenubarComponent`.

## Import & Quick Start

```typescript
import { PopupMenuComponent, PopupMenuItemComponent } from "@nanahoshi/mona-ui/popup-menu";
```

Add the components you need to your standalone component's `imports` array. Pass the element that opens the menu as `target`.

```html
<button #actions monaButton type="button" aria-label="Row actions" aria-haspopup="menu">
    <svg lucideEllipsis [size]="16" aria-hidden="true"></svg>
</button>

<mona-popup-menu [target]="actions" (menuSelect)="onAction($event)">
    <mona-popup-menu-item label="Edit" value="edit"></mona-popup-menu-item>
    <mona-popup-menu-item label="Delete" value="delete"></mona-popup-menu-item>
</mona-popup-menu>
```

```typescript
import type { PopupMenuItemClickEvent } from "@nanahoshi/mona-ui/popup-menu";

protected onAction(event: PopupMenuItemClickEvent): void {
    console.log(event.value);
}
```

## Anatomy

Items are projected directly inside `<mona-popup-menu>`.

```
mona-popup-menu
├── mona-popup-menu-item           — an action; items projected inside it make a submenu
├── mona-popup-menu-group          — consecutive items under a title
│   └── mona-popup-menu-item
├── mona-popup-menu-separator      — a divider
├── mona-popup-menu-checkbox-item  — an on/off setting
└── mona-popup-menu-radio-group    — one choice among several
    └── mona-popup-menu-radio-item
```

### Template directives

A template placed directly inside `<mona-popup-menu>` applies to every matching item. One placed inside an item applies to that item only.

| Directive                      | Applies to | `$implicit`         |
|--------------------------------|------------|---------------------|
| `monaPopupMenuGroupTemplate`   | Menu       | The group's title   |
| `monaPopupMenuIconTemplate`    | Menu, item | The menu item       |
| `monaPopupMenuShortcutTemplate`| Menu, item | The menu item       |
| `monaPopupMenuTextTemplate`    | Menu, item | The menu item       |

## Examples

### Submenus, groups and separators

Items projected inside an item make a submenu. Since the target is your own button, the example sets its `aria-haspopup` and `aria-expanded`, and follows the menu's `open` and `close` events.

```example
popup-menu/submenus
```

### Checkbox and radio items

```example
popup-menu/checkable
```

### Items from data

`items` takes plain `MenuItem` objects, and replaces any projected items when it isn't empty. Give each item a `value`, and read it from the click event.

```example
popup-menu/data
```

### Icons and shortcuts

Icons are decorative here, so they get `aria-hidden="true"`. The shortcut text only shows the keys; binding them is up to you.

```example
popup-menu/icons
```

### Opening it from code

Set `trigger` to `"none"` when the target shouldn't open the menu by itself, and call `openMenu()` when it should open. The target still decides where it appears.

```html
<div #row>{{ name() }}</div>
<mona-popup-menu #rowMenu trigger="none" [target]="row">
    <mona-popup-menu-item label="Edit"></mona-popup-menu-item>
</mona-popup-menu>
<button monaButton type="button" (click)="rowMenu.openMenu()">Show actions</button>
```

`openMenuAt(x, y)` opens it at a point instead, in CSS pixels from the viewport's top left as a pointer event's `clientX` and `clientY` are, such as where a drag was dropped: a file explorer asks there whether to copy, move or link what was dragged with the secondary button. It opens as a right-click at that point would, on the element of the target there, which `contextElement` gives, or on the target itself for a point outside it. With a `filter`, it opens only on a matching element there. The `anchor` and the connection points are ignored, a menu that is open already closes first, and the focus goes back where it was when the menu closes.

```typescript
protected onDrop(event: DropTargetEvent<Folder>): void {
    if (event.drag.button === "secondary") {
        this.dropMenu().openMenuAt(event.x, event.y);
    }
}
```

### Positioning against another element

`anchor` positions the menu against a different element from the one that opens it. The connection points choose which corner of each attaches to the other.

```html
<div #toolbar class="flex">
    <button #overflow monaButton type="button" aria-label="More" aria-haspopup="menu">…</button>
</div>
<mona-popup-menu
    anchorConnectionPoint="bottomleft"
    popupConnectionPoint="topleft"
    [anchor]="toolbar"
    [offset]="{ horizontal: 0, vertical: 2 }"
    [target]="overflow">
    <mona-popup-menu-item label="Export"></mona-popup-menu-item>
</mona-popup-menu>
```

## Appearance & Styling

`size` and `rounded` apply to the menu and its submenus, and so do `width` and `minWidth`, which take a number of pixels or a CSS length. `class` adds classes to the menu's popup.

```html
<mona-popup-menu class="max-h-80" rounded="large" size="small" [minWidth]="200" [target]="actions">
    <mona-popup-menu-item label="Edit"></mona-popup-menu-item>
</mona-popup-menu>
```

## Behavior

- **Toggling:** with `trigger="click"`, clicking the target while the menu is open closes it.
- **Closing:** the menu closes when an item is activated, on `Escape`, on a click outside, and on scroll.
- **Acting on an item:** `menuClick` comes while the menu is still open and has the focus; `menuSelect` comes with the same event once the menu has closed and the focus is back where it opened from. Act on the item in `menuSelect`: a dialog opened there returns the focus to the trigger when it closes, while one opened from `menuClick` would return it to the menu, which is gone by then. `menuSelect` waits for the menu's closing animation.
- **Keeping it open:** call `preventDefault()` on the `menuClick` event to keep the menu open and leave a checkbox or radio item as it was; `menuSelect` doesn't come then. Prevented on the item, the menu's own `menuClick` isn't emitted. Calling it on the `close` event stops that close, and `menuSelect` comes right away.
- **Checkable data items:** a `MenuItem` with `checkable` holds its state inside the menu. Read the new state from the event's `checked`, and keep it in your items if they can be replaced.
- **Disabled items** stay in the arrow-key order, so screen reader users learn they exist, but they can't be activated.
- **Target element:** `target` must be an element in the DOM, passed as a template reference or an `ElementRef`.
- **Which element it opened on:** `contextElement` is a signal of the element in the target that the menu last opened on: the element under the pointer, or, opened with `openMenu(true)` for the `ContextMenu` key or `Shift+F10`, the focused element in the target or the element its `aria-activedescendant` names; the target itself when there's none. It is set before the menu renders, and `menuClick` and `menuSelect` carry it as `contextElement`.
- **Opening on some elements only:** `filter` takes a CSS selector of the elements in the target that the menu opens on, such as a toolbar's tool buttons. The menu then opens only when the element under the pointer, or, from the keys, the focused element, matches it or is inside a match, and `contextElement` is that match. A click or right-click elsewhere in the target isn't prevented, so it does what it would outside the target. `openMenu()` without the keys opens nothing then, as the target isn't one of its own elements.

## Accessibility

Inside the menu, the keyboard works the same as in every Mona UI menu:

| Key                               | Action                                                                 |
|-----------------------------------|------------------------------------------------------------------------|
| `ArrowDown` / `ArrowUp`           | The next or previous item, wrapping around.                            |
| `Home` / `End`                    | The first or last item.                                                |
| `ArrowRight` (`ArrowLeft` in RTL) | Opens the highlighted item's submenu.                                  |
| `ArrowLeft` (`ArrowRight` in RTL) | Closes the submenu, back to its parent item.                           |
| `Enter` / `Space`                 | Activates the item, or opens its submenu.                              |
| `Escape`                          | Closes the open submenu, or the menu.                                  |
| `Tab`                             | Closes every open menu, and focus moves on from where the menu opened. |
| Typed characters                  | Jumps to the next item whose label starts with the typed text; the same character typed again steps on to the next item that starts with it. A search ends about a second after the last key, or at a key that moves. |

A menu opened from the keys (`openMenuViaKeyboard()`, or a submenu opened with `ArrowRight`) keeps the item they highlighted while the pointer rests where the menu appears. Once the pointer moves, the item under it takes over, as on hover.

When the menu closes, focus returns to where it was when the menu opened, or to the target if it can take focus.

**What you provide:** unlike `DropdownButtonComponent`, this component doesn't change your target element, so its ARIA is yours to set.

- Use a focusable element as the target, ideally a native `<button>`, so `Enter` and `Space` can open the menu.
- Give the target `aria-haspopup="menu"`, `aria-expanded`, and `aria-controls` while the menu is open.
- Name the menu with `aria-label` or `aria-labelledby`. Without either, the menu is named by the target if it has an `id`.
- To open with a highlighted item as a dropdown button does, call `openMenuViaKeyboard()` from your key handler.

```html
<button
    #actions
    id="row-actions"
    monaButton
    type="button"
    aria-haspopup="menu"
    [attr.aria-controls]="menuOpen() ? 'row-actions-menu' : null"
    [attr.aria-expanded]="menuOpen()"
    (keydown.arrowdown)="$event.preventDefault(); menu.openMenuViaKeyboard()"
    (keydown.arrowup)="$event.preventDefault(); menu.openMenuViaKeyboard(false, 'last')">
    Actions
</button>

<mona-popup-menu
    #menu
    id="row-actions-menu"
    [target]="actions"
    (close)="menuOpen.set(false)"
    (open)="menuOpen.set(true)">
    <mona-popup-menu-item label="Edit"></mona-popup-menu-item>
</mona-popup-menu>
```
