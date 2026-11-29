import { Component, signal } from "@angular/core";
import { type ComponentFixture, TestBed } from "@angular/core/testing";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DragPreviewTemplateDirective } from "../directives/drag-preview-template.directive";
import { DraggableDirective } from "../directives/draggable.directive";
import { DropTargetDirective } from "../directives/drop-target.directive";
import type { DragEndEvent } from "../models/DragEndEvent";
import type { DragInfo } from "../models/DragInfo";
import type { DragStartEvent } from "../models/DragStartEvent";
import type { DropEffect } from "../models/DropEffect";
import type { DropTargetEvent } from "../models/DropTargetEvent";
import { DRAG_SCROLL_EDGE, DragDropService } from "../services/drag-drop.service";

@Component({
    imports: [DragPreviewTemplateDirective, DraggableDirective, DropTargetDirective],
    template: `
        <main>
            <div
                id="source"
                [monaDraggable]="items()"
                [dragDisabled]="disabled()"
                [dragPreview]="usePreview() ? preview : null"
                [secondaryDrag]="secondary()"
                (click)="onClick()"
                (dragEnd)="ends.push($event)"
                (dragStart)="onStart($event)">
                Source
            </div>
            <section
                id="outer"
                monaDropTarget="Outer"
                dropEffect="copy"
                (dropTargetDrop)="drops.push($event)"
                (dropTargetEnter)="enters.push($event)"
                (dropTargetLeave)="leaves.push($event)">
                <div
                    id="inner"
                    monaDropTarget="Inner"
                    [dropDisabled]="innerDisabled()"
                    [dropEffect]="effectFor"
                    (dropTargetDrop)="drops.push($event)"
                    (dropTargetEnter)="enters.push($event)"
                    (dropTargetLeave)="leaves.push($event)">
                    Inner
                </div>
            </section>
            <div id="scroller" style="overflow-y: auto; height: 100px">
                <div id="scrolled" [monaDropTarget]="'Scrolled'">Scrolled</div>
            </div>
            <input id="field" aria-label="Field" [monaDraggable]="items()" (dragStart)="onStart($event)" />
            <ng-template #preview monaDragPreview let-data let-effect="effect" let-target="target">
                <span id="custom-preview">{{ effect }} {{ data.length }} to {{ target }}</span>
            </ng-template>
        </main>
    `
})
class HostComponent {
    public readonly disabled = signal(false);
    public readonly drags: DragInfo[] = [];
    public readonly drops: DropTargetEvent[] = [];
    public readonly ends: DragEndEvent<string[]>[] = [];
    public readonly enters: DropTargetEvent[] = [];
    public readonly innerDisabled = signal(false);
    public readonly items = signal(["a.txt", "b.txt"]);
    public readonly leaves: DropTargetEvent[] = [];
    public readonly secondary = signal(false);
    public readonly starts: DragStartEvent<string[]>[] = [];
    public readonly usePreview = signal(false);
    public readonly verdict = signal<DropEffect | null>(null);
    public clicks = 0;
    public refuse = false;

    /** Ctrl copies, as in a file explorer; otherwise a move, unless the test says what. */
    public readonly effectFor = (drag: DragInfo): DropEffect => {
        this.drags.push(drag);
        return this.verdict() ?? (drag.ctrlKey ? "copy" : "move");
    };

    public onClick(): void {
        this.clicks++;
    }

    public onStart(event: DragStartEvent<string[]>): void {
        this.starts.push(event);
        if (this.refuse) {
            event.preventDefault();
        }
    }
}

/** Where things are, by x: the source, the inner target, the outer target around it, then nothing. */
function elementAt(x: number, y: number): Element | null {
    if (y >= 500) {
        return document.getElementById("scrolled");
    }
    if (x < 100) {
        return document.getElementById("source");
    }
    if (x < 200) {
        return document.getElementById("inner");
    }
    if (x < 300) {
        return document.getElementById("outer");
    }
    return document.body;
}

function pointer(type: string, x: number, y: number, init: PointerEventInit = {}): PointerEvent {
    return new PointerEvent(type, {
        bubbles: true,
        button: type === "pointerdown" ? 0 : -1,
        buttons: type === "pointerup" ? 0 : 1,
        cancelable: true,
        clientX: x,
        clientY: y,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
        ...init
    });
}

function key(type: "keydown" | "keyup", name: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, key: name, ...init });
    window.dispatchEvent(event);
    return event;
}

function preview(): HTMLElement | null {
    return document.querySelector("mona-drag-preview");
}

describe("drag and drop", () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HostComponent;

    const element = (id: string): HTMLElement => fixture.nativeElement.querySelector(`#${id}`) as HTMLElement;
    const settle = (): void => {
        TestBed.tick();
    };
    const press = (id: string, init: PointerEventInit = {}): void => {
        element(id).dispatchEvent(pointer("pointerdown", 10, 10, init));
    };
    const move = (x: number, y = 10, init: PointerEventInit = {}): void => {
        window.dispatchEvent(pointer("pointermove", x, y, init));
        settle();
    };
    const release = (x: number, y = 10, init: PointerEventInit = {}): void => {
        window.dispatchEvent(pointer("pointerup", x, y, init));
        settle();
    };

    beforeEach(() => {
        Object.assign(document, { elementFromPoint: elementAt });
        TestBed.configureTestingModule({ imports: [HostComponent] });
        fixture = TestBed.createComponent(HostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        // Ends a drag a test left going, so the next one starts clean.
        key("keydown", "Escape");
        delete (document as Partial<Document>).elementFromPoint;
    });

    it("starts once the pointer moves 4 pixels with the button held, with what the source gives", () => {
        press("source");
        move(13, 13);

        expect(preview()).toBeNull();
        expect(host.starts).toEqual([]);

        move(14, 10);

        expect(preview()).not.toBeNull();
        expect(host.starts.map(start => start.data)).toEqual([["a.txt", "b.txt"]]);
        expect(preview()?.getAttribute("aria-hidden")).toBe("true");
    });

    it("drops on the target under the pointer, with what the drop does", () => {
        press("source");
        move(50);
        move(150);

        expect(host.enters).toEqual([expect.objectContaining({ effect: "move", target: "Inner" })]);
        expect(element("inner").hasAttribute("data-drop-target")).toBe(true);

        release(150);

        expect(host.drops).toEqual([
            {
                drag: {
                    altKey: false,
                    button: "main",
                    ctrlKey: false,
                    data: ["a.txt", "b.txt"],
                    metaKey: false,
                    shiftKey: false
                },
                effect: "move",
                target: "Inner",
                x: 150,
                y: 10
            }
        ]);
        expect(host.leaves).toEqual([]);
        expect(host.ends).toEqual([{ data: ["a.txt", "b.txt"], effect: "move" }]);
        expect(element("inner").hasAttribute("data-drop-target")).toBe(false);
        expect(preview()).toBeNull();
    });

    it("asks the target again as keys are pressed, and drops with the keys held then", () => {
        press("source");
        move(150);

        key("keydown", "Control", { ctrlKey: true });
        settle();

        expect(host.drags.at(-1)?.ctrlKey).toBe(true);
        expect(document.documentElement.classList).toContain("**:cursor-copy!");

        release(150, 10, { ctrlKey: true });

        expect(host.drops.map(drop => drop.effect)).toEqual(["copy"]);
        expect(host.ends.map(end => end.effect)).toEqual(["copy"]);
    });

    it("tells a target the drag left it, and the one it went to", () => {
        press("source");
        move(150);
        move(250);

        expect(host.leaves).toEqual([expect.objectContaining({ effect: "move", target: "Inner" })]);
        expect(host.enters.map(enter => enter.target)).toEqual(["Inner", "Outer"]);

        release(250);

        expect(host.drops).toEqual([expect.objectContaining({ effect: "copy", target: "Outer" })]);
    });

    it("goes to the target around one that is disabled", () => {
        host.innerDisabled.set(true);
        settle();
        press("source");
        move(150);

        expect(element("inner").hasAttribute("data-drop-target")).toBe(false);
        expect(element("outer").hasAttribute("data-drop-target")).toBe(true);

        release(150);

        expect(host.drops.map(drop => drop.target)).toEqual(["Outer"]);
    });

    it("refuses a drop where the target says none", () => {
        host.verdict.set("none");
        press("source");
        move(150);

        expect(host.enters).toEqual([expect.objectContaining({ effect: "none", target: "Inner" })]);
        expect(element("inner").hasAttribute("data-drop-target")).toBe(false);
        expect(document.documentElement.classList).toContain("**:cursor-no-drop!");

        release(150);

        expect(host.drops).toEqual([]);
        expect(host.leaves.map(leave => leave.target)).toEqual(["Inner"]);
        expect(host.ends.map(end => end.effect)).toEqual(["none"]);
    });

    it("follows a target whose answer changes while the drag is over it", () => {
        host.verdict.set("none");
        press("source");
        move(150);

        host.verdict.set("link");
        settle();

        expect(element("inner").hasAttribute("data-drop-target")).toBe(true);
        expect(document.documentElement.classList).toContain("**:cursor-alias!");
    });

    it("ends without a drop away from every target", () => {
        press("source");
        move(350);

        expect(host.enters).toEqual([]);

        release(350);

        expect(host.drops).toEqual([]);
        expect(host.ends.map(end => end.effect)).toEqual(["none"]);
        expect(document.documentElement.className).not.toContain("cursor");
    });

    it("cancels with Escape, which doesn't reach the page, and the button's release clicks nothing", () => {
        const seen: string[] = [];
        const listener = (event: KeyboardEvent): void => {
            seen.push(event.key);
        };
        document.addEventListener("keydown", listener);
        press("source");
        move(150);

        const escape = key("keydown", "Escape");
        settle();

        expect(escape.defaultPrevented).toBe(true);
        expect(seen).toEqual([]);
        expect(preview()).toBeNull();
        expect(host.leaves.map(leave => leave.target)).toEqual(["Inner"]);
        expect(host.ends.map(end => end.effect)).toEqual(["none"]);

        release(150);
        element("source").click();

        expect(host.drops).toEqual([]);
        expect(host.clicks).toBe(0);
        document.removeEventListener("keydown", listener);
    });

    it("drops the click that follows a drop, but not a later one", async () => {
        press("source");
        move(150);
        release(150);
        element("source").click();

        expect(host.clicks).toBe(0);

        await new Promise(resolve => setTimeout(resolve));
        element("source").click();

        expect(host.clicks).toBe(1);
    });

    it("ends without a drop when the button was let go where the page couldn't see it", () => {
        press("source");
        move(150);
        move(160, 10, { buttons: 0 });

        expect(preview()).toBeNull();
        expect(host.drops).toEqual([]);
        expect(host.ends.map(end => end.effect)).toEqual(["none"]);
    });

    it("drags nothing when the drag start is prevented, or the source is disabled", () => {
        host.refuse = true;
        press("source");
        move(150);

        expect(host.starts).toHaveLength(1);
        expect(preview()).toBeNull();

        release(150);
        host.refuse = false;
        host.disabled.set(true);
        settle();
        press("source");
        move(150);

        expect(host.starts).toHaveLength(1);
        expect(preview()).toBeNull();
    });

    it("doesn't start from a touch, another button, or a text field", () => {
        press("source", { pointerType: "touch" });
        move(150);
        release(150);
        press("source", { button: 2, buttons: 2 });
        move(150, 10, { buttons: 2 });
        release(150);
        press("field");
        move(150);

        expect(host.starts).toEqual([]);
        expect(preview()).toBeNull();
    });

    it("shows what a drop would do and how many items, without a template", () => {
        press("source");
        move(150);

        expect(preview()?.querySelector("[lucideArrowRight]")).not.toBeNull();
        expect(preview()?.textContent?.trim()).toBe("2");

        host.verdict.set("none");
        settle();

        expect(preview()?.querySelector("[lucideBan]")).not.toBeNull();
    });

    it("shows the template with what is dragged, the effect and the target", () => {
        host.usePreview.set(true);
        settle();
        press("source");
        move(350);

        expect(preview()?.querySelector("#custom-preview")?.textContent?.trim()).toBe("none 2 to");

        move(150);

        expect(preview()?.querySelector("#custom-preview")?.textContent?.trim()).toBe("move 2 to Inner");
    });

    it("follows the pointer", () => {
        press("source");
        move(150, 40);

        expect(preview()?.style.transform).toBe("translate(162px, 56px)");
    });

    it("scrolls what it comes near the edge of", async () => {
        const scroller = element("scroller");
        Object.defineProperties(scroller, {
            clientHeight: { configurable: true, value: 100 },
            scrollHeight: { configurable: true, value: 1000 }
        });
        scroller.getBoundingClientRect = (): DOMRect => new DOMRect(0, 500, 400, 100);
        press("source");
        move(150, 500 + 100 - DRAG_SCROLL_EDGE / 2);

        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

        expect(scroller.scrollTop).toBeGreaterThan(0);

        move(150, 550);
        const top = scroller.scrollTop;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

        expect(scroller.scrollTop).toBe(top);
    });

    it("has no accessibility violations with a drag over a target", async () => {
        press("source");
        move(150);

        const results = await axe.run(document.body);

        expect(results.violations).toEqual([]);
    });

    describe("with the secondary button", () => {
        const down = { button: 2, buttons: 2 };
        const held = { buttons: 2 };
        const up = { button: 2 };
        const contextMenu = (id: string): MouseEvent => {
            const event = new MouseEvent("contextmenu", { bubbles: true, button: 2, cancelable: true });
            element(id).dispatchEvent(event);
            return event;
        };

        beforeEach(() => {
            host.secondary.set(true);
            settle();
        });

        afterEach(async () => {
            // What a release swallows waits for the rest of its task: the next test's clicks are its own.
            await new Promise(resolve => setTimeout(resolve));
        });

        it("drags where the source lets it, says so to the targets, and drops where it's let go", () => {
            press("source", down);
            move(150, 10, held);

            expect(host.starts).toHaveLength(1);
            expect(host.enters).toEqual([
                expect.objectContaining({ drag: expect.objectContaining({ button: "secondary" }), target: "Inner" })
            ]);

            release(160, 20, up);

            expect(host.drops).toEqual([
                expect.objectContaining({
                    drag: expect.objectContaining({ button: "secondary" }),
                    effect: "move",
                    target: "Inner",
                    x: 160,
                    y: 20
                })
            ]);
            expect(host.ends.map(end => end.effect)).toEqual(["move"]);
        });

        it("swallows the context menu its release opens, but not a later one", async () => {
            const seen: Event[] = [];
            const listener = (event: Event): void => {
                seen.push(event);
            };
            document.addEventListener("contextmenu", listener);
            press("source", down);
            move(150, 10, held);
            release(150, 10, up);

            expect(contextMenu("inner").defaultPrevented).toBe(true);
            expect(seen).toEqual([]);

            await new Promise(resolve => setTimeout(resolve));

            expect(contextMenu("inner").defaultPrevented).toBe(false);
            expect(seen).toHaveLength(1);
            document.removeEventListener("contextmenu", listener);
        });

        it("swallows the context menu of the release after Escape cancels the drag", () => {
            press("source", down);
            move(150, 10, held);
            key("keydown", "Escape");
            settle();
            release(150, 10, up);

            expect(contextMenu("inner").defaultPrevented).toBe(true);
            expect(host.drops).toEqual([]);
            expect(host.ends.map(end => end.effect)).toEqual(["none"]);
        });

        it("ends without a drop when the secondary button was let go where the page couldn't see it", () => {
            press("source", down);
            move(150, 10, held);
            move(160, 10, { buttons: 1 });

            expect(preview()).toBeNull();
            expect(host.drops).toEqual([]);
            expect(host.ends.map(end => end.effect)).toEqual(["none"]);
        });

        it("starts no drag where a context menu opened as the button went down, as on macOS and Linux", () => {
            press("source", down);
            contextMenu("source");
            move(150, 10, held);

            expect(host.starts).toEqual([]);
            expect(preview()).toBeNull();
        });

        it("leaves the context menu after a drag of the main button alone", () => {
            press("source");
            move(150);
            release(150);

            expect(host.drops.map(drop => drop.drag.button)).toEqual(["main"]);
            expect(contextMenu("inner").defaultPrevented).toBe(false);
        });
    });

    describe("leaving the page", () => {
        let service: DragDropService;

        beforeEach(() => {
            service = TestBed.inject(DragDropService);
        });

        it("says when the pointer is past an edge of the page, and when it's back", () => {
            press("source");
            move(150);

            expect(service.outsidePage()).toBe(false);

            const seen: boolean[] = [];
            for (const [x, y] of [
                [-1, 10],
                [150, 10],
                [150, -3],
                [window.innerWidth, 10],
                [150, window.innerHeight],
                [150, window.innerHeight - 1]
            ]) {
                move(x, y);
                seen.push(service.outsidePage());
            }

            expect(seen).toEqual([true, false, true, true, true, false]);

            service.cancel();
        });

        it("ends without a drop when cancelled out there, and leaves the next click alone", () => {
            press("source");
            move(150);
            move(-20);
            service.cancel();
            settle();

            expect(service.outsidePage()).toBe(false);
            expect(service.drag()).toBeNull();
            expect(preview()).toBeNull();
            expect(host.drops).toEqual([]);
            expect(host.leaves.map(leave => leave.target)).toEqual(["Inner"]);
            expect(host.ends.map(end => end.effect)).toEqual(["none"]);

            // The button is let go where the page can't see it, and the next click is the page's again.
            element("source").click();

            expect(host.clicks).toBe(1);
        });

        it("drops nothing where the button is let go out there, and is back to false", () => {
            press("source");
            move(150);
            move(150, -10);

            expect(host.leaves.map(leave => leave.target)).toEqual(["Inner"]);

            release(150, -10);

            expect(service.outsidePage()).toBe(false);
            expect(host.drops).toEqual([]);
            expect(host.ends.map(end => end.effect)).toEqual(["none"]);
        });

        it("stays false for a drag from outside the page", () => {
            const drag = service.startExternal(["c.txt"], { x: 150, y: 10 });
            drag.move({ x: -5, y: 10 });

            expect(service.outsidePage()).toBe(false);

            drag.cancel();
        });
    });

    describe("from outside the page", () => {
        let service: DragDropService;

        beforeEach(() => {
            service = TestBed.inject(DragDropService);
        });

        afterEach(() => {
            service.cancel();
        });

        it("comes over the target at its point, with what it carries and the keys held there", () => {
            const drag = service.startExternal(["c.txt"], { shiftKey: true, x: 150, y: 10 });
            settle();

            expect(host.enters).toEqual([
                {
                    drag: {
                        altKey: false,
                        button: "main",
                        ctrlKey: false,
                        data: ["c.txt"],
                        metaKey: false,
                        shiftKey: true
                    },
                    effect: "move",
                    target: "Inner",
                    x: 150,
                    y: 10
                }
            ]);
            expect(element("inner").hasAttribute("data-drop-target")).toBe(true);
            expect([drag.effect(), drag.target()]).toEqual(["move", "Inner"]);
        });

        it("goes from target to target as it moves, and asks again as keys change", () => {
            const drag = service.startExternal(["c.txt"], { x: 50, y: 10 });

            expect([drag.effect(), drag.target()]).toEqual(["none", null]);

            drag.move({ x: 150, y: 10 });
            drag.move({ ctrlKey: true, x: 150, y: 10 });

            expect([drag.effect(), drag.target()]).toEqual(["copy", "Inner"]);
            expect(host.drags.at(-1)?.ctrlKey).toBe(true);

            drag.move({ x: 250, y: 10 });

            expect(host.enters.map(enter => enter.target)).toEqual(["Inner", "Outer"]);
            expect(host.leaves.map(leave => leave.target)).toEqual(["Inner"]);
            expect([drag.effect(), drag.target()]).toEqual(["copy", "Outer"]);
        });

        it("drops on the target where it's dropped, with the keys held then, and says what the drop did", () => {
            const drag = service.startExternal(["c.txt"], { x: 250, y: 10 });

            expect(drag.drop({ ctrlKey: true, x: 150, y: 10 })).toBe("copy");
            settle();

            expect(host.drops).toEqual([
                {
                    drag: {
                        altKey: false,
                        button: "main",
                        ctrlKey: true,
                        data: ["c.txt"],
                        metaKey: false,
                        shiftKey: false
                    },
                    effect: "copy",
                    target: "Inner",
                    x: 150,
                    y: 10
                }
            ]);
            expect(element("inner").hasAttribute("data-drop-target")).toBe(false);
            expect([drag.effect(), drag.target()]).toEqual(["none", null]);
            expect(service.drag()).toBeNull();
        });

        it("drops nothing away from every target, or where the target refuses it", () => {
            expect(service.startExternal(["c.txt"], { x: 350, y: 10 }).drop({ x: 350, y: 10 })).toBe("none");

            host.verdict.set("none");

            expect(service.startExternal(["c.txt"], { x: 150, y: 10 }).drop({ x: 150, y: 10 })).toBe("none");
            expect(host.drops).toEqual([]);
            expect(host.leaves).toEqual([expect.objectContaining({ effect: "none", target: "Inner" })]);
        });

        it("ends without a drop when cancelled, and does nothing once it has ended", () => {
            const drag = service.startExternal(["c.txt"], { x: 150, y: 10 });
            drag.cancel();
            drag.move({ x: 250, y: 10 });

            expect(drag.drop({ x: 250, y: 10 })).toBe("none");
            expect(host.enters.map(enter => enter.target)).toEqual(["Inner"]);
            expect(host.leaves.map(leave => leave.target)).toEqual(["Inner"]);
            expect(host.drops).toEqual([]);
            expect(service.drag()).toBeNull();
        });

        it("shows no preview and leaves the cursor to the app it comes from", () => {
            service.startExternal(["c.txt"], { x: 150, y: 10 });
            settle();

            expect(preview()).toBeNull();
            expect(document.documentElement.className).not.toContain("cursor");
        });

        it("ends a drag in progress without a drop, and lets no other start until it ends", () => {
            press("source");
            move(150);
            const first = service.startExternal(["c.txt"], { x: 250, y: 10 });
            settle();

            expect(host.ends).toEqual([{ data: ["a.txt", "b.txt"], effect: "none" }]);
            expect(host.drops).toEqual([]);
            expect(preview()).toBeNull();

            press("source");
            move(50);

            expect(host.starts).toHaveLength(1);
            expect(first.target()).toBe("Outer");

            const second = service.startExternal(["d.txt"], { x: 150, y: 10 });

            expect([first.effect(), first.target()]).toEqual(["none", null]);
            expect(second.target()).toBe("Inner");
            expect(first.drop({ x: 150, y: 10 })).toBe("none");
            expect(host.drops).toEqual([]);
        });

        it("scrolls what it comes near the edge of", async () => {
            const scroller = element("scroller");
            Object.defineProperties(scroller, {
                clientHeight: { configurable: true, value: 100 },
                scrollHeight: { configurable: true, value: 1000 }
            });
            scroller.getBoundingClientRect = (): DOMRect => new DOMRect(0, 500, 400, 100);
            service.startExternal(["c.txt"], { x: 150, y: 500 + 100 - DRAG_SCROLL_EDGE / 2 });

            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

            expect(scroller.scrollTop).toBeGreaterThan(0);
        });
    });
});
