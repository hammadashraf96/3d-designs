/* Pickers: <div data-pick="Label"> with children that carry data-name.
   Each child becomes a panel behind its own button. Without this script every panel simply shows. */
function pick(box) {
  const items = [...box.children].filter((c) => c.dataset.name);
  const list = document.createElement("div");
  list.className = "pick-tabs";
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", box.dataset.pick);
  const tabs = items.map((item) => {
    const linkable = Boolean(item.id);
    if (!linkable) item.id = `pick-${(pick.count = (pick.count || 0) + 1)}`;
    const b = document.createElement("button");
    b.type = "button";
    b.id = `${item.id}-tab`;
    b.textContent = item.dataset.name;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-controls", item.id);
    item.setAttribute("role", "tabpanel");
    item.setAttribute("aria-labelledby", b.id);
    b.addEventListener("click", () => {
      select(item);
      if (linkable) history.replaceState(null, "", `#${item.id}`);
    });
    list.append(b);
    return b;
  });
  function select(item) {
    items.forEach((x, i) => {
      x.hidden = x !== item;
      tabs[i].setAttribute("aria-selected", x === item);
      tabs[i].tabIndex = x === item ? 0 : -1;
    });
  }
  list.addEventListener("keydown", (e) => {
    const shown = tabs.filter((b) => !b.hidden), i = shown.indexOf(document.activeElement);
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: shown.length - 1 }[e.key];
    if (to === undefined || i < 0) return;
    e.preventDefault();
    const next = shown[(to + shown.length) % shown.length];
    next.focus(); next.click();
  });
  const fromHash = () => items.find((x) => `#${x.id}` === location.hash);
  addEventListener("hashchange", () => { const x = fromHash(); if (x) select(x); });
  box.prepend(list);
  box.classList.add("picked");
  if (items.length) select(fromHash() || items[0]);
}
document.querySelectorAll("[data-pick]").forEach(pick);
