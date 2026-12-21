/**
 * ui.js — Shared accessible UI interactions (no external libraries).
 *
 * Handles:
 *  - Password visibility toggle buttons ([data-password-toggle])
 *  - Dropdown / overflow menus ([data-menu-toggle] + [data-menu])
 *  - Modal dialogs with focus trapping & focus restoration
 *    ([data-dialog-open] / [data-dialog-close])
 */

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let lastOpener = null;

function closeAllMenus(except = null) {
  for (const menu of document.querySelectorAll('.wb-menu[data-open="true"]')) {
    if (menu === except) continue;
    menu.setAttribute("data-open", "false");
    const trigger = menu.parentElement?.querySelector("[data-menu-toggle]");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  }
}

export function openDialog(id, opener = null) {
  const backdrop = document.getElementById(id);
  if (!backdrop) return;
  lastOpener = opener || document.activeElement;
  backdrop.setAttribute("data-open", "true");
  backdrop.removeAttribute("aria-hidden");
  const focusTarget = backdrop.querySelector(
    "[data-autofocus], input:not([type=hidden]):not([disabled]), button:not([data-dialog-close]):not([disabled])"
  );
  (focusTarget || backdrop.querySelector(FOCUSABLE_SELECTOR))?.focus();
}

export function closeDialog(backdrop) {
  if (!backdrop) return;
  backdrop.setAttribute("data-open", "false");
  backdrop.setAttribute("aria-hidden", "true");
  if (lastOpener && typeof lastOpener.focus === "function") {
    lastOpener.focus();
    lastOpener = null;
  }
}

function initPasswordToggles() {
  document.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-password-toggle]");
    if (!btn) return;
    const targetId = btn.getAttribute("data-password-toggle");
    const input = targetId ? document.getElementById(targetId) : null;
    if (!input) return;

    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    const label = showing ? "Show password" : "Hide password";
    btn.setAttribute("aria-label", label);
    btn.setAttribute("aria-pressed", String(!showing));

    const showIcon = btn.querySelector("[data-eye-open]");
    const hideIcon = btn.querySelector("[data-eye-closed]");
    if (showIcon) showIcon.style.display = showing ? "inline-block" : "none";
    if (hideIcon) hideIcon.style.display = showing ? "none" : "inline-block";
  });
}

function initMenus() {
  document.addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-menu-toggle]");
    if (toggle) {
      event.stopPropagation();
      const menu = toggle.parentElement?.querySelector("[data-menu]");
      if (!menu) return;
      const isOpen = menu.getAttribute("data-open") === "true";
      closeAllMenus(isOpen ? null : menu);
      menu.setAttribute("data-open", String(!isOpen));
      toggle.setAttribute("aria-expanded", String(!isOpen));
      return;
    }

    if (!event.target.closest("[data-menu]")) {
      closeAllMenus();
    }
  });
}

function initDialogs() {
  document.addEventListener("click", (event) => {
    const opener = event.target.closest("[data-dialog-open]");
    if (opener) {
      const id = opener.getAttribute("data-dialog-open");
      if (id) openDialog(id, opener);
      return;
    }

    const closer = event.target.closest("[data-dialog-close]");
    if (closer) {
      closeDialog(closer.closest(".wb-dialog-backdrop"));
      return;
    }

    if (event.target.classList?.contains("wb-dialog-backdrop")) {
      closeDialog(event.target);
    }
  });
}

function initKeyboardTraps() {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAllMenus();
      for (const dialog of document.querySelectorAll('.wb-dialog-backdrop[data-open="true"]')) {
        closeDialog(dialog);
      }
      return;
    }

    // Focus trap inside an open modal dialog
    if (event.key !== "Tab") return;
    const openBackdrop = document.querySelector('.wb-dialog-backdrop[data-open="true"]');
    if (!openBackdrop) return;
    const focusables = Array.from(openBackdrop.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (el) => el.offsetParent !== null
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
}

export function initUI() {
  initPasswordToggles();
  initMenus();
  initDialogs();
  initKeyboardTraps();
}

initUI();
