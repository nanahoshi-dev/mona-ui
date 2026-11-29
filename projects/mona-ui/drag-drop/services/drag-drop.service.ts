import {
    ApplicationRef,
    type ComponentRef,
    computed,
    createComponent,
    DOCUMENT,
    effect,
    EnvironmentInjector,
    inject,
    Injectable,
    signal,
    untracked
} from "@angular/core";
import { DragPreviewComponent } from "../components/drag-preview/drag-preview.component";
import type { DragButton } from "../models/DragButton";
import type { DragInfo } from "../models/DragInfo";
import type { DragPoint } from "../models/DragPoint";
import type { DragPreviewContext } from "../models/DragPreviewContext";
import type { DropEffect } from "../models/DropEffect";
import type { DropTargetEvent } from "../models/DropTargetEvent";
import type { DragSourceStart, DropTargetRef } from "../models/DropTargetRef";
import type { ExternalDrag } from "../models/ExternalDrag";
import { DRAG_CURSOR_CLASSES, DRAGGING_ROOT_CLASSES } from "../styles/drag-drop.styles";

/** How far the pointer moves with the button held before a drag starts: Windows' 4 pixels either way. */
export const DRAG_THRESHOLD = 4;

/** How close to the edge of a scrolling element the pointer brings it to scroll, in pixels. */
export const DRAG_SCROLL_EDGE = 32;

/** How far a scrolling element scrolls in a frame, at most, with the pointer at its very edge. */
export const DRAG_SCROLL_STEP = 16;

/** Where the preview sits from the pointer, so the pointer's tip stays on what it points at. */
const PREVIEW_OFFSET = { x: 12, y: 16 };

/** Fields a drag doesn't start from, so text in them can still be selected by dragging. */
const FIELD_SELECTOR = `input, textarea, select, [contenteditable]:not([contenteditable="false"])`;

interface Keys {
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
}

interface Session {
    /** The button the drag is made with. */
    readonly button: DragButton;
    readonly data: unknown;
    readonly end: (effect: DropEffect) => void;
    /** The preview that follows the pointer, or null for a drag from outside the page, whose app shows its own. */
    readonly preview: ComponentRef<DragPreviewComponent> | null;
}

const NO_KEYS: Keys = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

/** The bit of a pointer event's `buttons` that each button sets while it is held. */
const BUTTON_BITS: Readonly<Record<DragButton, number>> = { main: 1, secondary: 2 };

function keysOf(event: KeyboardEvent | PointerEvent): Keys {
    return { altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey };
}

function keysAt(point: DragPoint): Keys {
    return {
        altKey: point.altKey ?? false,
        ctrlKey: point.ctrlKey ?? false,
        metaKey: point.metaKey ?? false,
        shiftKey: point.shiftKey ?? false
    };
}

function sameKeys(left: Keys, right: Keys): boolean {
    return (
        left.altKey === right.altKey &&
        left.ctrlKey === right.ctrlKey &&
        left.metaKey === right.metaKey &&
        left.shiftKey === right.shiftKey
    );
}

/** How far to scroll along one axis, from the pointer's distance to each edge: back near the start, on near the end. */
function scrollStep(fromStart: number, toEnd: number): number {
    const step = (distance: number): number =>
        Math.ceil(((DRAG_SCROLL_EDGE - Math.max(distance, 0)) / DRAG_SCROLL_EDGE) * DRAG_SCROLL_STEP);
    if (fromStart < DRAG_SCROLL_EDGE && fromStart <= toEnd) {
        return -step(fromStart);
    }
    return toEnd < DRAG_SCROLL_EDGE ? step(toEnd) : 0;
}

/**
 * Runs the drags over the page's drop targets, one at a time. `monaDraggable`, grid rows and tiles start them with the
 * pointer's main button, or its secondary one where they allow it, and `startExternal` starts one that comes from
 * outside the page, such as files dragged from another app. A drag finds the target under it, scrolls what it nears
 * the edge of, and drops on the target where it ends.
 */
@Injectable({ providedIn: "root" })
export class DragDropService {
    readonly #application = inject(ApplicationRef);
    readonly #document = inject(DOCUMENT);
    readonly #injector = inject(EnvironmentInjector);
    readonly #keys = signal<Keys>(NO_KEYS);
    readonly #outsidePage = signal(false);
    readonly #previewContext = computed<DragPreviewContext>(() => {
        const data = this.drag()?.data;
        return { $implicit: data, data, effect: this.effect(), target: this.#target()?.value() ?? null };
    });
    readonly #session = signal<Session | null>(null);
    readonly #target = signal<DropTargetRef | null>(null);
    readonly #targets = new WeakMap<Element, DropTargetRef>();
    /** The cursor's classes on the root element now. */
    #cursor = "";
    #disarm: (() => void) | null = null;
    #frame = 0;
    /** The element last found under the pointer, and the element around it that scrolls, if any. */
    #hit: Element | null = null;
    #pointer = { x: 0, y: 0 };
    #pointerId = -1;
    #scroller: Element | null = null;
    #stop: (() => void) | null = null;

    /** The drag in progress, or null. */
    public readonly drag = computed<DragInfo | null>(() => {
        const session = this.#session();
        return session === null ? null : { button: session.button, data: session.data, ...this.#keys() };
    });

    /** What a drop where the pointer is would do: `"none"` away from every target, or where the target refuses it. */
    public readonly effect = computed<DropEffect>(() => {
        const drag = this.drag();
        const target = this.#target();
        return drag === null || target === null ? "none" : (target.effect(drag) ?? "none");
    });

    /**
     * Whether the pointer of the drag in progress is outside the page, such as past the edge of the window of a
     * desktop app the page runs in. Such an app can hand the drag to the system's own drag and drop there, so it
     * drops in other apps, and end it here with `cancel()`. Always false for a drag from outside the page.
     */
    public readonly outsidePage = this.#outsidePage.asReadonly();

    /**
     * @hidden
     * The target under the pointer, or null.
     */
    public readonly target = this.#target.asReadonly();

    public constructor() {
        effect(() => {
            const session = this.#session();
            // A drag from outside the page has the cursor its app gives it.
            const cursor = session?.preview == null ? "" : DRAG_CURSOR_CLASSES[this.effect()];
            untracked(() => this.setCursor(cursor));
        });
    }

    /**
     * @hidden
     * Arms a drag from a `pointerdown`: once the pointer moves far enough with the button held, `start` says what
     * to drag, or null for nothing. The main button of a mouse or a pen arms one, and the secondary button too when
     * `secondary` says so, but never in a text field.
     */
    public arm(down: PointerEvent, secondary: boolean, start: (move: PointerEvent) => DragSourceStart | null): void {
        const window = this.#document.defaultView;
        const button: DragButton | null =
            down.button === 0 ? "main" : down.button === 2 && secondary ? "secondary" : null;
        if (
            window === null ||
            this.#session() !== null ||
            button === null ||
            !down.isPrimary ||
            down.pointerType === "touch" ||
            (down.target instanceof Element && down.target.closest(FIELD_SELECTOR) !== null)
        ) {
            return;
        }
        this.#disarm?.();
        const listeners = new AbortController();
        const options = { capture: true, signal: listeners.signal };
        const disarm = (): void => {
            listeners.abort();
            if (this.#disarm === disarm) {
                this.#disarm = null;
            }
        };
        this.#disarm = disarm;
        window.addEventListener(
            "pointermove",
            (move: PointerEvent) => {
                if (move.pointerId !== down.pointerId) {
                    return;
                }
                if ((move.buttons & BUTTON_BITS[button]) === 0) {
                    disarm();
                    return;
                }
                const dx = Math.abs(move.clientX - down.clientX);
                const dy = Math.abs(move.clientY - down.clientY);
                if (dx < DRAG_THRESHOLD && dy < DRAG_THRESHOLD) {
                    return;
                }
                disarm();
                const drag = start(move);
                if (drag !== null) {
                    this.begin(drag, move, button);
                }
            },
            options
        );
        window.addEventListener("pointerup", disarm, options);
        window.addEventListener("pointercancel", disarm, options);
        // An image or a link would start the browser's own drag, which takes the pointer away.
        window.addEventListener("dragstart", event => event.preventDefault(), options);
        if (button === "secondary") {
            // Where the system opens context menus as the button goes down, as macOS and Linux do, one opened: no drag.
            window.addEventListener("contextmenu", disarm, options);
        }
    }

    /** Ends the drag in progress, if any, without a drop. */
    public cancel(): void {
        this.finish(null);
    }

    /**
     * @hidden
     * Makes an element a drop target: a drag over it, or over anything inside it that isn't a target for the drag,
     * asks `target`. Returns what unregisters it.
     */
    public register(element: Element, target: DropTargetRef): () => void {
        this.#targets.set(element, target);
        this.#hit = null;
        return () => {
            if (this.#targets.get(element) === target) {
                this.#targets.delete(element);
                this.#hit = null;
            }
        };
    }

    /**
     * Starts a drag that comes from outside the page at a point, such as files dragged from another app, which the
     * browser, or the native app the page runs in, reports as it goes. Drop targets take it as they take a
     * `monaDraggable`'s, with `data` as what is dragged. No preview follows it and the cursor is left alone, since the
     * app it comes from shows its own. A drag in progress ends first, without a drop, and no other starts until this
     * one ends. Returns the drag, to move, drop or cancel.
     */
    public startExternal(data: unknown, point: DragPoint): ExternalDrag {
        this.#disarm?.();
        this.finish(null);
        const window = this.#document.defaultView;
        const session: Session = { button: "main", data, end: (): void => undefined, preview: null };
        this.#keys.set(keysAt(point));
        this.#session.set(session);
        this.#stop = () => {
            window?.cancelAnimationFrame(this.#frame);
            this.#frame = 0;
        };
        this.moveTo(point.x, point.y);
        if (window !== null) {
            this.#frame = window.requestAnimationFrame(() => this.onFrame());
        }

        const current = (): boolean => untracked(this.#session) === session;
        const moveTo = (to: DragPoint): void => {
            this.setKeys(keysAt(to));
            this.moveTo(to.x, to.y);
        };
        return {
            cancel: () => {
                if (current()) {
                    this.finish(null);
                }
            },
            drop: to => {
                if (!current()) {
                    return "none";
                }
                moveTo(to);
                return this.finish(untracked(this.#target));
            },
            effect: computed(() => (this.#session() === session ? this.effect() : "none")),
            move: to => {
                if (current()) {
                    moveTo(to);
                }
            },
            target: computed(() => (this.#session() === session ? (this.#target()?.value() ?? null) : null))
        };
    }

    private begin(start: DragSourceStart, move: PointerEvent, button: DragButton): void {
        const window = this.#document.defaultView;
        if (window === null) {
            return;
        }
        const preview = createComponent(DragPreviewComponent, { environmentInjector: this.#injector });
        preview.setInput("context", this.#previewContext);
        preview.setInput("template", start.preview);
        this.#application.attachView(preview.hostView);
        const element = preview.location.nativeElement as HTMLElement;
        Object.assign(element.style, { left: "0px", top: "0px" });
        this.#document.body.appendChild(element);

        this.#keys.set(keysOf(move));
        this.#session.set({ button, data: start.data, end: start.end ?? ((): void => undefined), preview });
        this.#pointerId = move.pointerId;
        const root = this.#document.documentElement;
        root.classList.add(DRAGGING_ROOT_CLASSES);
        this.#document.getSelection()?.removeAllRanges();
        // The root keeps the pointer, so the drag goes on when the element it started on scrolls away.
        try {
            root.setPointerCapture?.(move.pointerId);
        } catch {
            // The pointer is gone already; the next move or `pointerup` ends the drag.
        }

        const listeners = new AbortController();
        const options = { capture: true, signal: listeners.signal };
        window.addEventListener("pointermove", (event: PointerEvent) => this.onPointerMove(event), options);
        window.addEventListener("pointerup", (event: PointerEvent) => this.onPointerUp(event), options);
        window.addEventListener("pointercancel", () => this.finish(null), options);
        window.addEventListener("keydown", (event: KeyboardEvent) => this.onKey(event), options);
        window.addEventListener("keyup", (event: KeyboardEvent) => this.onKey(event), options);
        window.addEventListener("blur", () => this.finish(null), options);
        window.addEventListener("dragstart", event => event.preventDefault(), options);
        this.#stop = () => {
            listeners.abort();
            window.cancelAnimationFrame(this.#frame);
            this.#frame = 0;
            try {
                root.releasePointerCapture?.(this.#pointerId);
            } catch {
                // It was released already.
            }
            root.classList.remove(DRAGGING_ROOT_CLASSES);
        };

        this.moveTo(move.clientX, move.clientY);
        this.#outsidePage.set(this.isOutsidePage(move.clientX, move.clientY));
        this.#frame = window.requestAnimationFrame(() => this.onFrame());
    }

    /** What a target is told, with what a drop there would do, or does, and where the drag is. */
    private eventFor(target: DropTargetRef, drag: DragInfo, effect = target.effect(drag) ?? "none"): DropTargetEvent {
        return { drag, effect, target: target.value(), ...this.#pointer };
    }

    /** Ends the drag: dropped on `target`, or with no drop when it is null. Returns what the drop did. */
    private finish(target: DropTargetRef | null): DropEffect {
        const session = this.#session();
        if (session === null) {
            return "none";
        }
        const drag = this.drag() as DragInfo;
        const effect = target === null ? "none" : this.effect();
        const current = this.#target();
        this.#stop?.();
        this.#stop = null;
        this.#hit = null;
        this.#scroller = null;
        this.#session.set(null);
        this.#target.set(null);
        this.#keys.set(NO_KEYS);
        this.#outsidePage.set(false);
        if (session.preview !== null) {
            this.#application.detachView(session.preview.hostView);
            session.preview.destroy();
            session.preview.location.nativeElement.remove();
        }
        this.setCursor("");
        if (target !== null && effect !== "none") {
            target.drop(this.eventFor(target, drag, effect));
        } else if (current !== null) {
            current.leave(this.eventFor(current, drag));
        }
        const dropped = target !== null ? effect : "none";
        session.end(dropped);
        return dropped;
    }

    /** The target under a point: the innermost registered element there whose target takes the drag. */
    private hitTest(x: number, y: number): DropTargetRef | null {
        const drag = this.drag();
        const hit = this.isOutsidePage(x, y) ? null : (this.#document.elementFromPoint?.(x, y) ?? null);
        if (hit !== this.#hit) {
            this.#hit = hit;
            this.#scroller = this.scrollerOf(hit);
        }
        if (drag === null) {
            return null;
        }
        for (let element = hit; element !== null; element = element.parentElement) {
            const target = this.#targets.get(element);
            if (target !== undefined && target.effect(drag) !== null) {
                return target;
            }
        }
        return null;
    }

    /** Whether a point is past an edge of the page's viewport, where nothing of the page is. */
    private isOutsidePage(x: number, y: number): boolean {
        const window = this.#document.defaultView;
        return window !== null && (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight);
    }

    private moveTo(x: number, y: number): void {
        this.#pointer = { x, y };
        const preview = this.#session()?.preview?.location.nativeElement as HTMLElement | undefined;
        if (preview !== undefined) {
            preview.style.transform = `translate(${x + PREVIEW_OFFSET.x}px, ${y + PREVIEW_OFFSET.y}px)`;
        }
        this.retarget();
    }

    private onFrame(): void {
        const window = this.#document.defaultView;
        if (window === null || this.#session() === null) {
            return;
        }
        const scroller = this.#scroller;
        if (scroller !== null) {
            const { x, y } = this.#pointer;
            const rect = scroller.getBoundingClientRect();
            const dx = scroller.scrollWidth > scroller.clientWidth ? scrollStep(x - rect.left, rect.right - x) : 0;
            const dy = scroller.scrollHeight > scroller.clientHeight ? scrollStep(y - rect.top, rect.bottom - y) : 0;
            if (dx !== 0 || dy !== 0) {
                scroller.scrollLeft += dx;
                scroller.scrollTop += dy;
                // What is under the pointer moved with the content.
                this.#hit = null;
                this.retarget();
            }
        }
        this.#frame = window.requestAnimationFrame(() => this.onFrame());
    }

    private onKey(event: KeyboardEvent): void {
        // Keys belong to the drag while it lasts, so the page's own shortcuts don't act on what is dragged.
        event.stopImmediatePropagation();
        if (event.type === "keydown" && event.key === "Escape") {
            event.preventDefault();
            const button = untracked(this.#session)?.button ?? "main";
            this.finish(null);
            this.suppressClickAfterRelease(button);
            return;
        }
        this.setKeys(keysOf(event));
    }

    private onPointerMove(event: PointerEvent): void {
        if (event.pointerId !== this.#pointerId) {
            return;
        }
        // The button was let go where the page couldn't see it, such as outside the window.
        const button = untracked(this.#session)?.button ?? "main";
        if ((event.buttons & BUTTON_BITS[button]) === 0) {
            this.finish(null);
            return;
        }
        this.setKeys(keysOf(event));
        this.moveTo(event.clientX, event.clientY);
        this.#outsidePage.set(this.isOutsidePage(event.clientX, event.clientY));
    }

    private onPointerUp(event: PointerEvent): void {
        if (event.pointerId !== this.#pointerId) {
            return;
        }
        this.setKeys(keysOf(event));
        this.moveTo(event.clientX, event.clientY);
        this.suppressRelease(untracked(this.#session)?.button ?? "main");
        this.finish(this.#target());
    }

    /** Finds the target under the pointer again, and tells the old and the new one if it changed. */
    private retarget(): void {
        const next = this.hitTest(this.#pointer.x, this.#pointer.y);
        const current = this.#target();
        if (next === current) {
            return;
        }
        const drag = this.drag() as DragInfo;
        this.#target.set(next);
        if (current !== null) {
            current.leave(this.eventFor(current, drag));
        }
        if (next !== null) {
            next.enter(this.eventFor(next, drag));
        }
    }

    /** The element around `element` that scrolls, or null. */
    private scrollerOf(element: Element | null): Element | null {
        const window = this.#document.defaultView;
        for (let candidate = element; candidate !== null && window !== null; candidate = candidate.parentElement) {
            if (candidate === this.#document.documentElement || candidate === this.#document.body) {
                return null;
            }
            const style = window.getComputedStyle(candidate);
            const scrollsY = /auto|scroll/.test(style.overflowY) && candidate.scrollHeight > candidate.clientHeight;
            const scrollsX = /auto|scroll/.test(style.overflowX) && candidate.scrollWidth > candidate.clientWidth;
            if (scrollsY || scrollsX) {
                return candidate;
            }
        }
        return null;
    }

    private setCursor(classes: string): void {
        if (classes === this.#cursor) {
            return;
        }
        const root = this.#document.documentElement;
        if (this.#cursor !== "") {
            root.classList.remove(...this.#cursor.split(" "));
        }
        if (classes !== "") {
            root.classList.add(...classes.split(" "));
        }
        this.#cursor = classes;
    }

    private setKeys(keys: Keys): void {
        if (!sameKeys(keys, this.#keys())) {
            this.#keys.set(keys);
        }
    }

    /** After Escape, the button is still held: what its release makes is dropped too. */
    private suppressClickAfterRelease(button: DragButton): void {
        const window = this.#document.defaultView;
        if (window === null) {
            return;
        }
        const listeners = new AbortController();
        const options = { capture: true, signal: listeners.signal };
        window.addEventListener(
            "pointerup",
            () => {
                listeners.abort();
                this.suppressRelease(button);
            },
            options
        );
        window.addEventListener("pointercancel", () => listeners.abort(), options);
    }

    /**
     * What follows the `pointerup` ending a drag is dropped: the main button's click would select what the drag started
     * on, and the secondary button's context menu would open on where it ended, as Windows opens it on the release.
     */
    private suppressRelease(button: DragButton): void {
        const window = this.#document.defaultView;
        if (window === null) {
            return;
        }
        const listeners = new AbortController();
        window.addEventListener(
            button === "main" ? "click" : "contextmenu",
            event => {
                event.preventDefault();
                event.stopImmediatePropagation();
                listeners.abort();
            },
            { capture: true, signal: listeners.signal }
        );
        // It comes in the same task as the `pointerup`, or not at all.
        window.setTimeout(() => listeners.abort());
    }
}
