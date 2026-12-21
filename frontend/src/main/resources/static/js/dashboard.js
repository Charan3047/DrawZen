/**
 * dashboard.js — Client-side search and ownership filtering for the dashboard.
 *
 * Works purely against the rendered board cards (no extra backend requests).
 * Filters: "all" | "mine" (owner) | "shared" (editor or viewer).
 */

import { openDialog } from "./ui.js";

const searchInput = document.getElementById("boardSearch");
const filterButtons = Array.from(document.querySelectorAll("[data-filter]"));
const cards = Array.from(document.querySelectorAll("[data-board-card]"));
const emptyFiltered = document.getElementById("filteredEmpty");
const countLabel = document.getElementById("boardCount");
const resetBtn = document.getElementById("resetFiltersBtn");

let activeFilter = "all";

function applyFilters() {
  const query = (searchInput?.value || "").trim().toLowerCase();
  let visible = 0;

  for (const card of cards) {
    const title = (card.getAttribute("data-title") || "").toLowerCase();
    const role = (card.getAttribute("data-role") || "").toLowerCase();

    const matchesFilter =
      activeFilter === "all" ||
      (activeFilter === "mine" && role === "owner") ||
      (activeFilter === "shared" && role !== "owner");
    const matchesSearch = !query || title.includes(query);

    const show = matchesFilter && matchesSearch;
    card.hidden = !show;
    if (show) visible += 1;
  }

  if (countLabel) {
    countLabel.textContent =
      visible === 1 ? "1 board" : `${visible} boards`;
  }

  if (emptyFiltered) {
    emptyFiltered.hidden = !(cards.length > 0 && visible === 0);
  }
}

for (const btn of filterButtons) {
  btn.addEventListener("click", () => {
    activeFilter = btn.getAttribute("data-filter") || "all";
    for (const other of filterButtons) {
      other.setAttribute("aria-pressed", String(other === btn));
    }
    applyFilters();
  });
}

searchInput?.addEventListener("input", applyFilters);

resetBtn?.addEventListener("click", () => {
  if (searchInput) searchInput.value = "";
  activeFilter = "all";
  for (const btn of filterButtons) {
    btn.setAttribute("aria-pressed", String(btn.getAttribute("data-filter") === "all"));
  }
  applyFilters();
});

// Automatically reopen the New Board dialog if the server redirected back
// with a validation error and preserved the title.
const createDialog = document.getElementById("newBoardDialog");
if (createDialog?.getAttribute("data-auto-open") === "true") {
  openDialog("newBoardDialog");
}

applyFilters();
