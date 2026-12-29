import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { createPortal } from "react-dom";
import { letGo } from "@/lib/focus";
import { byTouch } from "@/lib/touch";
import { cn } from "@/lib/utils";
import type { ResolvedTray } from "./trays";

/** Tray icon A: 24 viewBox, currentColor stroke, square caps, 15 px beside the name. */
export function TrayIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <path d="M3 9v8.5h18V9" />
      <path d="M6.5 13.5h11" />
    </svg>
  );
}

export const TRAY_PANEL_ID = "tray-list-panel";
export const trayTabId = (trayId: string | null) =>
  trayId ? `tray-tab-${trayId}` : "tray-tab-inbox";

type MenuState = {
  tray: ResolvedTray;
  x: number;
  y: number;
  trigger: HTMLButtonElement | null;
};

const LONG_PRESS_MS = 500;
const MOVE_CANCEL_PX = 10;

export const TraysBar = memo(function TraysBar({
  trays,
  activeTrayId,
  showIcon,
  onSelect,
  onEditTray,
}: {
  trays: ResolvedTray[];
  activeTrayId: string | null;
  showIcon: boolean;
  onSelect: (trayId: string | null) => void;
  onEditTray: (trayId: string) => void;
}) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const inboxTabRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const pressRef = useRef<{
    timer: number;
    x: number;
    y: number;
    fired: boolean;
  } | null>(null);

  useEffect(() => {
    const el = activeTrayId
      ? tabRefs.current.get(activeTrayId)
      : inboxTabRef.current;
    el?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  }, [activeTrayId, trays]);

  useEffect(() => {
    return () => {
      if (pressRef.current) window.clearTimeout(pressRef.current.timer);
    };
  }, []);

  // Close menu if the tray disappears.
  useEffect(() => {
    if (menu && !trays.some((t) => t.id === menu.tray.id)) {
      setMenu(null);
    }
  }, [menu, trays]);

  if (!trays.length) return null;

  const order: (string | null)[] = [null, ...trays.map((t) => t.id)];

  function openMenuAt(
    tray: ResolvedTray,
    x: number,
    y: number,
    trigger: HTMLButtonElement | null,
  ) {
    setMenu({ tray, x, y, trigger });
  }

  function openMenuOnElement(tray: ResolvedTray, el: HTMLButtonElement) {
    const rect = el.getBoundingClientRect();
    openMenuAt(tray, rect.left, rect.bottom + 4, el);
  }

  function clearLongPress() {
    if (pressRef.current) {
      window.clearTimeout(pressRef.current.timer);
      pressRef.current = null;
    }
  }

  function handleTouchStart(
    tray: ResolvedTray,
    e: ReactTouchEvent<HTMLButtonElement>,
  ) {
    clearLongPress();
    if (e.touches.length !== 1) return;
    const { clientX, clientY } = e.touches[0];
    const target = e.currentTarget;
    const state = {
      x: clientX,
      y: clientY,
      fired: false,
      timer: window.setTimeout(() => {
        state.fired = true;
        if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(10);
        openMenuOnElement(tray, target);
      }, LONG_PRESS_MS),
    };
    pressRef.current = state;
  }

  function handleTouchMove(e: ReactTouchEvent<HTMLButtonElement>) {
    const p = pressRef.current;
    if (!p || p.fired || e.touches.length !== 1) {
      clearLongPress();
      return;
    }
    const dx = e.touches[0].clientX - p.x;
    const dy = e.touches[0].clientY - p.y;
    if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
      clearLongPress();
    }
  }

  function handleTouchEnd(e: ReactTouchEvent<HTMLButtonElement>) {
    const p = pressRef.current;
    if (p?.fired) {
      e.preventDefault();
    }
    clearLongPress();
  }

  function handleContextMenu(
    tray: ResolvedTray,
    e: ReactMouseEvent<HTMLButtonElement>,
  ) {
    e.preventDefault();
    e.stopPropagation();
    openMenuAt(tray, e.clientX, e.clientY, e.currentTarget);
  }

  function handleTabKeyDown(
    tray: ResolvedTray | null,
    e: ReactKeyboardEvent<HTMLButtonElement>,
  ) {
    if (tray && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
      e.preventDefault();
      e.stopPropagation();
      openMenuOnElement(tray, e.currentTarget);
      return;
    }

    const idx = order.indexOf(tray ? tray.id : null);
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % order.length;
    else if (e.key === "ArrowLeft")
      next = (idx - 1 + order.length) % order.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = order.length - 1;
    if (next < 0) return;

    e.preventDefault();
    const targetId = order[next];
    onSelect(targetId);
    const el = targetId
      ? tabRefs.current.get(targetId)
      : inboxTabRef.current;
    el?.focus();
  }

  const tabClass = (selected: boolean) =>
    cn(
      "inline-flex h-10 shrink-0 select-none items-center gap-1.5 whitespace-nowrap px-3 text-[14px] transition-colors duration-75 max-md:min-h-[44px] max-md:min-w-[44px] pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]",
      selected
        ? "text-foreground"
        : "text-muted-foreground hover:text-foreground",
    );

  return (
    <>
      <div
        role="tablist"
        aria-label="Inbox trays"
        aria-orientation="horizontal"
        onClick={letGo}
        className="-mx-4 flex shrink-0 flex-nowrap items-stretch gap-0.5 overflow-x-auto overscroll-x-contain border-b px-4 whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:-mx-8 md:px-8"
      >
        <button
          ref={inboxTabRef}
          type="button"
          role="tab"
          id={trayTabId(null)}
          aria-selected={activeTrayId === null}
          aria-controls={TRAY_PANEL_ID}
          tabIndex={activeTrayId === null ? 0 : -1}
          onClick={() => onSelect(null)}
          onKeyDown={(e) => handleTabKeyDown(null, e)}
          className={tabClass(activeTrayId === null)}
        >
          Inbox
        </button>
        {trays.map((tray) => {
          const selected = activeTrayId === tray.id;
          return (
            <button
              key={tray.id}
              ref={(el) => {
                if (el) tabRefs.current.set(tray.id, el);
                else tabRefs.current.delete(tray.id);
              }}
              type="button"
              role="tab"
              id={trayTabId(tray.id)}
              aria-selected={selected}
              aria-controls={TRAY_PANEL_ID}
              tabIndex={selected ? 0 : -1}
              data-tray-id={tray.id}
              style={{ WebkitTouchCallout: "none" }}
              onClick={() => {
                if (pressRef.current?.fired) return;
                onSelect(tray.id);
              }}
              onContextMenu={(e) => handleContextMenu(tray, e)}
              onTouchStart={(e) => handleTouchStart(tray, e)}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={clearLongPress}
              onKeyDown={(e) => handleTabKeyDown(tray, e)}
              className={tabClass(selected)}
            >
              {showIcon && <TrayIcon />}
              {tray.name}
            </button>
          );
        })}
      </div>
      {menu && (
        <TrayContextMenu
          tray={menu.tray}
          x={menu.x}
          y={menu.y}
          trigger={menu.trigger}
          onEdit={() => {
            const id = menu.tray.id;
            setMenu(null);
            onEditTray(id);
          }}
          onClose={() => {
            const trigger = menu.trigger;
            setMenu(null);
            if (!byTouch() && trigger?.isConnected) trigger.focus();
          }}
        />
      )}
    </>
  );
});

function TrayContextMenu({
  tray,
  x,
  y,
  trigger,
  onEdit,
  onClose,
}: {
  tray: ResolvedTray;
  x: number;
  y: number;
  trigger: HTMLButtonElement | null;
  onEdit: () => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const maxX = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxY = Math.max(pad, window.innerHeight - rect.height - pad);
    setPos({
      left: Math.min(Math.max(pad, x), maxX),
      top: Math.min(Math.max(pad, y), maxY),
    });
  }, [x, y, tray.id]);

  useEffect(() => {
    const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    (first ?? menuRef.current)?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (e: Event) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        !menuRef.current.contains(e.target) &&
        !(trigger && trigger.contains(e.target))
      ) {
        onClose();
      }
    };
    const close = () => onClose();
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("touchstart", onPointerDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("touchstart", onPointerDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [onClose, trigger]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Tray actions for ${tray.name}`}
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top }}
      className="window pop-in fixed z-[60] min-w-[168px] rounded-[2px] bg-popover py-1 text-popover-foreground outline-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        role="menuitem"
        className="flex min-h-10 w-full items-center px-3.5 py-2 text-left text-[14px] hover:bg-secondary focus:bg-secondary focus:outline-none pointer-coarse:min-h-[44px]"
        onClick={onEdit}
      >
        Edit tray
      </button>
    </div>,
    document.body,
  );
}
