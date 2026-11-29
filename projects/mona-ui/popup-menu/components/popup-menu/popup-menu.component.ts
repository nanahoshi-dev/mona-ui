import { Point } from "@angular/cdk/drag-drop";
import {
    Component,
    computed,
    contentChild,
    contentChildren,
    DestroyRef,
    DOCUMENT,
    effect,
    ElementRef,
    inject,
    input,
    output,
    type Signal,
    signal,
    untracked
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { classInputToClass, type ClassInputType } from "@nanahoshi/mona-ui/common";
import { rxTimeout, toCssValue } from "@nanahoshi/mona-ui/internal";
import {
    ConnectionPoint,
    PopupAnchor,
    PopupCloseEvent,
    PopupOffset,
    PopupRef,
    PopupService
} from "@nanahoshi/mona-ui/popup";
import { any, select } from "@mirei/ts-collections";
import { fromEvent, Subject, Subscription, take, takeUntil, tap } from "rxjs";
import { PopupMenuCloseEvent } from "../../models/PopupMenuCloseEvent";
import {
    PopupMenuGroupTemplateToken,
    PopupMenuIconTemplateToken,
    PopupMenuShortcutTemplateToken,
    PopupMenuTextTemplateToken,
    PopupMenuToken,
    MenuItem,
    PopupMenuItem,
    PopupMenuItemClickEvent,
    preparePopupMenuItems
} from "@nanahoshi/mona-ui/internal/popup-menu";
import type {
    PopupMenuCloseRequest,
    PopupMenuInitialFocus,
    PopupMenuListConfig
} from "../../models/PopupMenuListConfig";
import { PopupMenuNavigationEvent } from "../../models/PopupMenuNavigationEvent";
import type { PopupMenuTrigger } from "../../models/PopupMenuTrigger";
import { PopupMenuVariantInput, PopupMenuVariantProps } from "../../styles/popup-menu.styles";
import { groupPopupMenuItems, isMenuOwnedCheckState } from "../../utils/popup-menu.utils";
import { PopupMenuListComponent } from "../popup-menu-list/popup-menu-list.component";

/** What the component keeps about the menu it has open. */
interface OpenMenuState {
    /** The item chosen in the menu, reported through `menuSelect` once the menu has closed. */
    chosen: PopupMenuItemClickEvent | null;
    readonly close$: Subject<void>;
    /** The element in the target the menu opened on. */
    readonly contextElement: HTMLElement;
    ref: PopupRef | null;
    restoreFocus: boolean;
    readonly returnFocusTo: HTMLElement | null;
}

/** Context menu events that a menu opened for, so menus on ancestor targets leave them alone. */
const handledContextMenuEvents = new WeakSet<Event>();

/**
 * The context menu events `openMenu` dispatches for the ContextMenu key and Shift+F10. They are known by identity:
 * Chromium reads the `button` of -1 they are made with back as 0.
 */
const keyboardContextMenuEvents = new WeakSet<Event>();

@Component({
    selector: "mona-popup-menu",
    template: "",
    host: {
        // The name goes to the menu when it opens. The host has no role, which may not carry one.
        "[attr.aria-label]": "null",
        "[attr.aria-labelledby]": "null"
    }
})
export class PopupMenuComponent implements PopupMenuVariantInput {
    readonly #contextElement = signal<HTMLElement | null>(null);
    readonly #destroyRef = inject(DestroyRef);
    readonly #document = inject(DOCUMENT);
    readonly #menuItemClick$ = new Subject<PopupMenuItemClickEvent>();
    readonly #navigate$ = new Subject<PopupMenuNavigationEvent>();
    readonly #popupService = inject(PopupService);
    #destroyed = false;
    #open: OpenMenuState | null = null;
    #pendingInitialFocus: PopupMenuInitialFocus | null = null;
    #suppressNextTrustedContextMenu = false;
    #triggerSubscription: Subscription | null = null;
    private readonly groupTemplateConfig = contentChild(PopupMenuGroupTemplateToken, {
        descendants: false
    });
    private readonly iconTemplateConfig = contentChild(PopupMenuIconTemplateToken, {
        descendants: false
    });
    private readonly nestedComponents = contentChildren(PopupMenuToken, { descendants: false });
    private readonly shortcutTemplateConfig = contentChild(PopupMenuShortcutTemplateToken, {
        descendants: false
    });
    private readonly textTemplateConfig = contentChild(PopupMenuTextTemplateToken, {
        descendants: false
    });
    protected readonly menuItems = computed(() => {
        const inputItems = this.items();
        if (any(inputItems)) {
            const items = select(inputItems, i =>
                Object.hasOwn(i, "uid") ? (i as PopupMenuItem) : preparePopupMenuItems([i as MenuItem])[0]
            );
            return groupPopupMenuItems(items);
        }
        const items = this.nestedComponents().flatMap(i => i.getPopupMenuItem());
        return groupPopupMenuItems(items);
    });

    /**
     * @description The element to position the menu against, when it isn't the `target`.
     * Ignored when `openAtPointer` is set.
     */
    public readonly anchor = input<ElementRef<HTMLElement> | Element>();

    /**
     * @description The point on the anchor that the menu attaches to.
     * Ignored when `openAtPointer` is set.
     */
    public readonly anchorConnectionPoint = input<ConnectionPoint | null>();

    /**
     * @description The accessible name of the root menu. Takes precedence over `aria-labelledby`.
     */
    public readonly ariaLabel = input("", { alias: "aria-label" });

    /**
     * @description The ids of the elements that name the root menu. When neither this nor `aria-label` is set, the
     * menu is named by the target element if it has an id.
     */
    public readonly ariaLabelledBy = input("", { alias: "aria-labelledby" });

    /**
     * @description The event that is emitted when the popup menu is closed.
     */
    // eslint-disable-next-line @angular-eslint/no-output-native -- renaming the output would break existing (close) bindings
    public readonly close = output<PopupMenuCloseEvent>();

    /**
     * The element in the target that the menu last opened on: the element under the pointer, or, for a menu opened from
     * the keyboard, the element in the target that had the focus, or the one its `aria-activedescendant` names; the
     * target itself when there's none. With a `filter`, it is the element that matched, the closest one around that
     * element. It is set as the menu opens, before the menu renders, so the menu's name and items can be worked out
     * from it, and stays until the menu opens again. The menu's click events carry it too.
     */
    public readonly contextElement: Signal<HTMLElement | null> = this.#contextElement.asReadonly();

    /**
     * @description A CSS selector of the elements in the target that the menu opens on, for one menu that serves many
     * elements, such as the rows of a list. The menu then opens only on an element that matches it, or on an element
     * inside one: the element under the pointer, or, from the ContextMenu key or Shift+F10, the focused element or its
     * `aria-activedescendant`. Elsewhere in the target, the event is left alone, as one outside the target is, so the
     * browser's own menu, or a menu on an element around the target, can open. Elements added later match too. Empty,
     * the menu opens anywhere in the target.
     * @default ""
     */
    public readonly filter = input<string>("");

    /**
     * @description The items to render in the popup menu.
     * If provided, it will override the menu items defined by projected menu item components.
     */
    public readonly items = input<Iterable<PopupMenuItem | MenuItem>>([]);

    /**
     * @description Emitted when a menu item is activated, while the menu is still open and has the focus. Prevent it
     * to keep the menu open. To act on the item, for example to open a dialog, use `menuSelect`, which comes once the
     * menu has closed.
     */
    public readonly menuClick = output<PopupMenuItemClickEvent>();

    /**
     * @description The id of the popup menu's root element.
     */
    public readonly menuId = input<string>("", { alias: "id" });

    /**
     * @description Emitted when a menu item is chosen, once the menu has closed and the focus is back where the menu
     * opened from: the place to act on the item, as a dialog opened here returns the focus there. Carries the event
     * `menuClick` emitted, and doesn't come when that event was prevented. When a `close` handler keeps the menu
     * open, it comes right away.
     */
    public readonly menuSelect = output<PopupMenuItemClickEvent>();

    /**
     * @description Sets the minimum width of the popup menu.
     * This will be applied to the root menu and all submenus.
     */
    public readonly minWidth = input<string | number>();

    /**
     * @description Emitted when an arrow key moves through the menu, or tries to leave it.
     */
    public readonly navigate = output<PopupMenuNavigationEvent>();

    /**
     * @description The distance between the menu and its anchor.
     */
    public readonly offset = input<PopupOffset>();

    /**
     * @description The event that is emitted when the popup menu is opened.
     */
    public readonly open = output<void>();

    /**
     * @description Opens the menu where the pointer is, instead of against the `anchor` or `target`. Opened from the
     * keyboard, it opens at the center of the target.
     */
    public readonly openAtPointer = input(false);

    /**
     * @description The point on the menu that attaches to the anchor.
     * Ignored when `openAtPointer` is set.
     */
    public readonly popupConnectionPoint = input<ConnectionPoint | null>();

    /**
     * @description Sets the border radius of the popup menu.
     * This will be applied to the root menu and all submenus.
     */
    public readonly rounded = input<PopupMenuVariantProps["rounded"]>("medium");

    /**
     * @description Sets the size of the popup menu.
     * This will be applied to the root menu and all submenus.
     */
    public readonly size = input<PopupMenuVariantProps["size"]>("medium");

    /**
     * @description The element that opens the menu. The menu is positioned against it unless `anchor` is set.
     */
    public readonly target = input.required<ElementRef<HTMLElement> | Element>();

    /**
     * @description What opens the menu: a click on the target, a right-click on it, or `"none"` to open it only
     * from code, through `openMenu()` or `openMenuAt()`.
     */
    public readonly trigger = input<PopupMenuTrigger>("click");

    /**
     * @description Extra classes for the menu's popup.
     */
    public readonly userClass = input<string, ClassInputType>(undefined, {
        alias: "class",
        transform: value => classInputToClass(value)
    });

    /**
     * @description Sets the width of the popup menu.
     * This will be applied to the root menu and all submenus.
     */
    public readonly width = input<string | number>();

    public constructor() {
        this.setMenuItemClickSubscription();
        this.setNavigationSubscription();
        // Listen on the current target for the current trigger, and move the listener when either changes.
        effect(() => {
            const target = this.#element(this.target());
            const trigger = this.trigger();
            untracked(() => {
                this.#triggerSubscription?.unsubscribe();
                this.#triggerSubscription = target ? this.setTriggerSubscription(target, trigger) : null;
            });
        });
        this.#destroyRef.onDestroy(() => {
            this.#destroyed = true;
            this.#triggerSubscription?.unsubscribe();
            const open = this.#open;
            if (open) {
                open.restoreFocus = false;
                open.ref?.close();
            }
        });
    }

    /**
     * @description Keeps focus where it is when the open menu closes, instead of returning it to the element that
     * had it before the menu opened. Used when another menu takes over, as in a menubar.
     */
    public clearFocusRestoration(): void {
        if (this.#open) {
            this.#open.restoreFocus = false;
        }
    }

    /**
     * @description Closes the menu. Focus returns to the element that had it before the menu opened, unless focus
     * has already moved elsewhere.
     */
    public closeMenu(): void {
        this.#open?.ref?.close();
    }

    /**
     * @description Opens the menu, as if the target had been clicked. From the ContextMenu key or Shift+F10, with
     * `openAtPointer` and no `anchor`, it opens at the focused element inside the target, such as a list's focused
     * item, or at the element its `aria-activedescendant` names; otherwise at the target's center. With a `filter`, it
     * opens only on an element that matches: from the keys, around the focused element; otherwise, never, as the
     * target isn't one of its own elements.
     * @param viaContextMenuKey Whether the menu opens from the ContextMenu key or Shift+F10.
     */
    public openMenu(viaContextMenuKey: boolean = false): void {
        const targetElement = this.#element(this.target());
        if (!targetElement) {
            return;
        }
        // A fake event passes the position, for openAtPointer, when the menu opens from the keyboard.
        if (viaContextMenuKey) {
            // The keys on an element the menu doesn't open on are left to the browser, and to menus around the target.
            if (this.#openingElement(this.#focusedElementIn(targetElement), targetElement) === null) {
                return;
            }
            const { x, y } = this.#keyboardPosition(targetElement);
            const contextMenuEvent = new MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: x,
                clientY: y,
                button: -1
            });
            keyboardContextMenuEvents.add(contextMenuEvent);
            const ownerDocument = targetElement.ownerDocument;
            const suppressNativeContextMenu = (nativeEvent: Event): void => {
                if (nativeEvent.isTrusted) {
                    nativeEvent.preventDefault();
                    ownerDocument.removeEventListener("contextmenu", suppressNativeContextMenu, { capture: true });
                }
            };
            this.#suppressNextTrustedContextMenu = true;
            ownerDocument.addEventListener("contextmenu", suppressNativeContextMenu, { capture: true });
            targetElement.dispatchEvent(contextMenuEvent);
            rxTimeout(
                this.#destroyRef,
                () => {
                    this.#suppressNextTrustedContextMenu = false;
                    ownerDocument.removeEventListener("contextmenu", suppressNativeContextMenu, { capture: true });
                },
                500
            );
            return;
        }
        const event = new MouseEvent(this.trigger(), { bubbles: true, cancelable: true });
        targetElement.dispatchEvent(event);
    }

    /**
     * @description Opens the menu at a point, such as where something was dropped, as a right-click there would: on the
     * element of the target under the point, or on the target itself when the point is outside it. With a `filter`, it
     * opens only on an element there that matches. The `anchor` and the connection points are ignored, as with
     * `openAtPointer`, and a menu that is open already closes first. The focus goes back where it was when the menu
     * closes.
     * @param x The distance from the viewport's left edge, in CSS pixels, as a pointer event's `clientX` is.
     * @param y The distance from the viewport's top edge, in CSS pixels, as a pointer event's `clientY` is.
     */
    public openMenuAt(x: number, y: number): void {
        const targetElement = this.#element(this.target());
        if (!targetElement) {
            return;
        }
        const contextElement = this.#openingElement(this.#document.elementFromPoint?.(x, y) ?? null, targetElement);
        if (contextElement === null) {
            return;
        }
        this.#closeForReopening();
        const event = new MouseEvent("contextmenu", { clientX: x, clientY: y });
        this.openFor(event, targetElement, contextElement, { x, y });
    }

    /**
     * @description Opens the menu as the keyboard does, with its first (or last) item highlighted.
     * @param viaContextMenuKey Whether the menu opens from the ContextMenu key or Shift+F10.
     * @param focus The item to highlight: "first" (ArrowDown, Enter, Space) or "last" (ArrowUp).
     */
    public openMenuViaKeyboard(viaContextMenuKey: boolean = false, focus: PopupMenuInitialFocus = "first"): void {
        this.#pendingInitialFocus = focus;
        this.openMenu(viaContextMenuKey);
        this.#pendingInitialFocus = null;
    }

    /**
     * @deprecated Focus now returns to the element that had it before the menu opened after every close.
     */
    public setRestoreFocusForKeyboard(): void {
        if (this.#open) {
            this.#open.restoreFocus = true;
        }
    }

    /** Closes the open menu, if any, for one opening at a new point: the focus stays with the new menu. */
    #closeForReopening(): void {
        const open = this.#open;
        if (open) {
            open.restoreFocus = false;
            open.ref?.close();
            this.#open = null;
        }
    }

    /**
     * The element in the target a menu opens on for an event: from the keyboard, the focused element in the target or
     * its active descendant; from the pointer, the element under it. `null` when the menu doesn't open there.
     */
    #contextElementOf(event: MouseEvent, targetElement: HTMLElement): HTMLElement | null {
        const element = this.#fromKeyboard(event)
            ? this.#focusedElementIn(targetElement)
            : event.target instanceof Element
              ? event.target
              : null;
        return this.#openingElement(element, targetElement);
    }

    #element(value: ElementRef<HTMLElement> | Element | undefined | null): HTMLElement | null {
        const element = value instanceof ElementRef ? value.nativeElement : value;
        return element instanceof HTMLElement ? element : null;
    }

    /** The focused element in the target, or the element its `aria-activedescendant` names there. */
    #focusedElementIn(targetElement: HTMLElement): HTMLElement | null {
        const document = targetElement.ownerDocument;
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement) || !targetElement.contains(focused)) {
            return null;
        }
        const descendantId = focused.getAttribute("aria-activedescendant");
        const descendant = descendantId ? document.getElementById(descendantId) : null;
        return descendant != null && targetElement.contains(descendant) ? descendant : focused;
    }

    /**
     * Whether a context menu event comes from the ContextMenu key or Shift+F10: one `openMenu` dispatched, or one the
     * browser marks with a `button` of -1, as Chromium does for its own.
     */
    #fromKeyboard(event: MouseEvent): boolean {
        return keyboardContextMenuEvents.has(event) || event.button < 0;
    }

    /**
     * Where a menu opened from the keyboard goes: the middle of the focused element inside the target, or of its
     * active descendant, as far as it shows inside the target; otherwise the target's middle.
     */
    #keyboardPosition(targetElement: HTMLElement): { x: number; y: number } {
        const target = targetElement.getBoundingClientRect();
        const box = this.#focusedElementIn(targetElement)?.getBoundingClientRect() ?? target;
        const left = Math.max(box.left, target.left);
        const right = Math.min(box.right, target.right);
        const top = Math.max(box.top, target.top);
        const bottom = Math.min(box.bottom, target.bottom);
        if (right <= left || bottom <= top) {
            return { x: target.left + target.width / 2, y: target.top + target.height / 2 };
        }
        return { x: (left + right) / 2, y: (top + bottom) / 2 };
    }

    /**
     * The element in the target that a menu opens on, given the element it is opened at. Without a `filter`, that
     * element (for an SVG graphic, the HTML element it is in), or the target itself for one outside it. With one, the
     * closest element in the target that matches, from that element up, or `null` for none: the menu doesn't open.
     */
    #openingElement(element: Element | null, targetElement: HTMLElement): HTMLElement | null {
        let html = element;
        while (html != null && !(html instanceof HTMLElement)) {
            html = html.parentElement;
        }
        const inTarget = html != null && targetElement.contains(html) ? html : null;
        const filter = this.filter();
        if (!filter) {
            return inTarget ?? targetElement;
        }
        const match = inTarget?.closest(filter);
        return match instanceof HTMLElement && match !== targetElement && targetElement.contains(match) ? match : null;
    }

    /**
     * Closes the menu for a chosen item, and reports the choice once the menu has closed and given the focus back.
     */
    private closeForChoice(event: PopupMenuItemClickEvent): void {
        const open = this.#open;
        if (!open?.ref) {
            this.menuSelect.emit(event);
            return;
        }
        open.chosen = event;
        if (!open.ref.close()) {
            // A close handler kept the menu open. The choice stands, so it is reported now.
            open.chosen = null;
            this.menuSelect.emit(event);
        }
    }

    private closeFromList(state: OpenMenuState, options: PopupMenuCloseRequest): void {
        if (this.#open !== state || !state.ref) {
            return;
        }
        if (options.focusLeftTo) {
            // Focus moved out of the menus. A move to the trigger is the trigger's own business (it toggles).
            const target = this.#element(this.target());
            const anchor = this.#element(this.anchor());
            if (target?.contains(options.focusLeftTo) || anchor?.contains(options.focusLeftTo)) {
                return;
            }
            state.restoreFocus = false;
        }
        if (options.tab) {
            // Tab leaves the menu as it would leave the trigger: focus the trigger now, before the browser moves
            // focus on from it.
            state.restoreFocus = false;
            state.returnFocusTo?.focus();
        }
        state.ref.close();
    }

    /** Makes the menu's popup: at `point` when one is given, otherwise where the event and the inputs put it. */
    private createMenu(event: MouseEvent, state: OpenMenuState, point?: Point): PopupRef {
        const anchor = point ?? this.getPopupAnchor(event);
        const atPoint = point !== undefined || this.openAtPointer();
        const anchorConnectionPoint = atPoint ? undefined : this.anchorConnectionPoint();
        const targetId = this.#element(this.target())?.id ?? "";
        const data: PopupMenuListConfig = {
            ariaLabel: this.ariaLabel,
            closeMenu: options => this.closeFromList(state, options),
            contextElement: state.contextElement,
            initialFocus: this.#pendingInitialFocus,
            isRoot: true,
            items: this.menuItems,
            labelledBy: this.ariaLabelledBy() || targetId || null,
            level: 0,
            menuId: this.menuId(),
            menuItemClick$: this.#menuItemClick$,
            minWidth: computed(() => toCssValue(this.minWidth()) ?? null),
            navigate$: this.#navigate$,
            parentClose$: state.close$,
            popupGroupTemplate: computed(() => this.groupTemplateConfig()?.template ?? null),
            popupIconTemplate: computed(() => this.iconTemplateConfig()?.template ?? null),
            popupShortcutTemplate: computed(() => this.shortcutTemplateConfig()?.template ?? null),
            popupTextTemplate: computed(() => this.textTemplateConfig()?.template ?? null),
            rounded: computed(() => this.rounded()),
            size: computed(() => this.size()),
            width: computed(() => toCssValue(this.width()) ?? null)
        };
        return this.#popupService.create({
            anchor,
            anchorConnectionPoint,
            closeOnScroll: true,
            content: PopupMenuListComponent,
            data,
            minWidth: toCssValue(this.minWidth()),
            offset: this.offset(),
            popupClass: this.userClass(),
            popupConnectionPoint: atPoint ? undefined : this.popupConnectionPoint(),
            restoreFocus: false,
            width: toCssValue(this.width())
        });
    }

    private getPopupAnchor(event: MouseEvent): PopupAnchor {
        const anchorElement = this.anchor();
        const targetElement = this.target();
        const targetInput = anchorElement ?? targetElement;
        const atPointer = this.openAtPointer();
        const actualTargetElement = targetInput instanceof ElementRef ? targetInput.nativeElement : targetInput;
        let anchor: Point | Element;
        if (atPointer) {
            // From the keyboard: the anchor's center, or where openMenu put the event, at the focus.
            const fromKeyboard = this.#fromKeyboard(event);
            if (fromKeyboard && anchorElement != null) {
                const rect = actualTargetElement.getBoundingClientRect();
                anchor = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            } else if (fromKeyboard) {
                anchor = { x: event.clientX, y: event.clientY };
            } else {
                anchor = { x: event.x, y: event.y };
            }
        } else {
            anchor = actualTargetElement;
        }
        return anchor;
    }

    private openFor(event: MouseEvent, targetElement: HTMLElement, contextElement: HTMLElement, point?: Point): void {
        const opener = this.#document.activeElement as HTMLElement | null;
        const hasOpener = !!opener && opener !== this.#document.body;
        // Focus in another menu (a menubar moving to the next menu) leaves with that menu, so it can't come back there.
        const openerInMenu = hasOpener && !!opener.closest("mona-popup-menu-list");
        const targetFocusable = targetElement.tabIndex >= 0 || (openerInMenu && targetElement.hasAttribute("tabindex"));
        // A menu opened from the keyboard goes back to the element the keys came from (a split button's main button).
        const viaKeyboard = this.#pendingInitialFocus !== null;
        let returnFocusTo: HTMLElement | null = null;
        if (hasOpener && !openerInMenu && (viaKeyboard || targetElement.contains(opener))) {
            returnFocusTo = opener;
        } else if (targetFocusable) {
            returnFocusTo = targetElement;
        } else if (hasOpener && !openerInMenu) {
            returnFocusTo = opener;
        }
        const state: OpenMenuState = {
            chosen: null,
            close$: new Subject<void>(),
            contextElement,
            ref: null,
            restoreFocus: true,
            returnFocusTo
        };
        // Before the menu is made, so a name and items worked out from it are the menu's from its first render.
        this.#contextElement.set(state.contextElement);
        const ref = this.createMenu(event, state, point);
        state.ref = ref;
        this.#open = state;
        this.open.emit();
        ref.beforeClose.pipe(takeUntil(ref.closed)).subscribe(e => {
            // A menu closed because its component is destroyed has no one left to tell.
            if (this.#destroyed) {
                return;
            }
            const popupCloseEvent = e.result as PopupCloseEvent;
            const closeEvent = new PopupMenuCloseEvent(popupCloseEvent);
            this.close.emit(closeEvent);
            if (closeEvent.isDefaultPrevented()) {
                e.preventDefault();
            }
        });
        ref.closeStart.pipe(take(1)).subscribe(() => {
            state.close$.next();
            // A menu that is closing is closed for the trigger: the next trigger opens a new one.
            if (this.#open === state) {
                this.#open = null;
            }
        });
        ref.closed.pipe(take(1)).subscribe(() => {
            state.close$.complete();
            if (this.#open === state) {
                this.#open = null;
            }
            // Return focus unless another menu opened meanwhile, or focus has moved on.
            if (state.restoreFocus && this.#open === null) {
                this.restoreFocus(state.returnFocusTo);
            }
            const chosen = state.chosen;
            if (chosen && !this.#destroyed) {
                // The popup leaves the page right after `closed`, in the same task: report the choice once it has.
                queueMicrotask(() => {
                    if (!this.#destroyed) {
                        this.menuSelect.emit(chosen);
                    }
                });
            }
        });
    }

    private restoreFocus(element: HTMLElement | null): void {
        if (!element || !element.isConnected) {
            return;
        }
        const active = this.#document.activeElement;
        if (active && active !== this.#document.body && !active.closest("mona-popup-menu-list")) {
            return;
        }
        element.focus();
    }

    private setMenuItemClickSubscription(): void {
        this.#menuItemClick$
            .pipe(
                takeUntilDestroyed(this.#destroyRef),
                tap(event => {
                    this.menuClick.emit(event);
                    if (event.isDefaultPrevented()) {
                        return;
                    }
                    const item = event.item;
                    if (isMenuOwnedCheckState(item)) {
                        item.checked.set(event.checked === true);
                    }
                    this.closeForChoice(event);
                })
            )
            .subscribe();
    }

    private setNavigationSubscription(): void {
        this.#navigate$
            .pipe(
                takeUntilDestroyed(this.#destroyRef),
                tap(e => this.navigate.emit(e))
            )
            .subscribe();
    }

    private setTriggerSubscription(targetElement: HTMLElement, trigger: PopupMenuTrigger): Subscription {
        return fromEvent<MouseEvent>(targetElement, trigger)
            .pipe(takeUntilDestroyed(this.#destroyRef))
            .subscribe(e => {
                if (e.isTrusted && this.#suppressNextTrustedContextMenu) {
                    e.preventDefault();
                    this.#suppressNextTrustedContextMenu = false;
                    return;
                }
                // A context menu on a nested target already opened for this event.
                if (trigger === "contextmenu" && handledContextMenuEvents.has(e)) {
                    e.preventDefault();
                    return;
                }
                const contextElement = this.#contextElementOf(e, targetElement);
                if (contextElement === null) {
                    // Not on an element the filter names: the event goes on as one outside the target would.
                    return;
                }
                e.preventDefault();
                const open = this.#open;
                if (open) {
                    if (trigger !== "contextmenu" && !this.openAtPointer()) {
                        // The trigger toggles the menu.
                        open.ref?.close();
                        return;
                    }
                    // A context menu opens again at the new point.
                    this.#closeForReopening();
                }
                if (trigger === "contextmenu") {
                    handledContextMenuEvents.add(e);
                }
                this.openFor(e, targetElement, contextElement);
            });
    }
}
