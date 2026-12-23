/* Motion layer, shared by Hammad Ashraf's sites (see motion.css). Plain script, no framework; does nothing under reduced motion
   except the tab marker and copy buttons, which are not motion. */
(() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const root = document.documentElement;
  const tabs = [...document.querySelectorAll('nav[aria-label="Pages"] a, nav .tabs a')];

  // Page to page: tell the transition which way along the tabs we went, so the content slides that way
  const order = (url) => { try { const u = new URL(url, location.href).pathname.split("/").pop() || "index.html"; if (u === "index.html") return -1; return tabs.findIndex((a) => (new URL(a.href).pathname.split("/").pop() || "index.html") === u); } catch { return -1; } };
  addEventListener("pagereveal", (e) => {
    const from = window.navigation?.activation?.from?.url;
    if (!e.viewTransition || !from) return;
    if (order(location.href) < order(from)) e.viewTransition.types.add("back");
  });

  // The marker under the current tab (it glides between pages)
  const cur = tabs.find((a) => a.getAttribute("aria-current") === "page");
  if (cur) { cur.classList.add("m-tab-host"); const m = document.createElement("span"); m.className = "m-tab"; m.setAttribute("aria-hidden", "true"); cur.append(m); }

  // Copy buttons: [data-copy="text"] copies it and says so for a moment
  document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); } catch { return; }
    const was = b.innerHTML; b.innerHTML = '<span class="m-copied">Copied</span>'; setTimeout(() => (b.innerHTML = was), 1600);
  }));

  if (still) return;
  root.classList.add("m-js");

  // Kinetic headline: split the main heading's words, keeping its markup and what a screen reader hears
  const h1 = document.querySelector("main h1, h1");
  if (h1 && !h1.closest("[data-no-motion]")) {
    let i = 0;
    const walk = (n) => [...n.childNodes].forEach((c) => {
      if (c.nodeType === 3) {
        const f = document.createDocumentFragment();
        c.textContent.split(/(\s+)/).forEach((w) => {
          if (!w) return;
          if (/^\s+$/.test(w)) { f.append(w); return; }
          const o = document.createElement("span"), s = document.createElement("span");
          o.className = "m-w"; s.textContent = w; s.style.setProperty("--i", i++); o.append(s); f.append(o);
        });
        c.replaceWith(f);
      } else if (c.nodeType === 1 && !/^(svg|img|canvas)$/i.test(c.tagName)) walk(c);
    });
    walk(h1); h1.classList.add("m-kin");
    requestAnimationFrame(() => requestAnimationFrame(() => h1.classList.add("m-go")));
  }

  // Things come in as they scroll into view, a few at a time
  const pick = "main :is(h2, h3, p, li, figure, table, pre, blockquote, dl, form, img, canvas, [class*='card'], [class*='tile'])";
  const seen = new Set();
  const els = [...document.querySelectorAll(pick)].filter((el) => {
    if (el.closest("nav, header, h1, [data-no-motion], .m-kin")) return false;
    for (let p = el.parentElement; p; p = p.parentElement) if (seen.has(p)) return false;
    seen.add(el); return true;
  });
  let batch = 0, frame = 0;
  const io = new IntersectionObserver((es) => {
    const now = performance.now();
    if (now - frame > 80) batch = 0;
    frame = now;
    es.forEach((e) => { if (!e.isIntersecting) return; e.target.style.setProperty("--d", Math.min(batch++ * 45, 360) + "ms"); e.target.classList.add("m-on"); io.unobserve(e.target); });
  }, { rootMargin: "0px 0px -6% 0px" });
  els.forEach((el) => { el.classList.add("m-rv"); io.observe(el); });
  // never leave anything hidden: whatever has not come in after a while shows
  setTimeout(() => els.forEach((el) => { if (el.getClientRects().length) el.classList.add("m-on"); }), 6000);
  addEventListener("beforeprint", () => els.forEach((el) => el.classList.add("m-on")));

  // How far down the page you are, on long pages only
  const bar = document.createElement("div"); bar.className = "m-bar"; bar.setAttribute("aria-hidden", "true");
  let tick = 0;
  const upd = () => { tick = 0; const h = root.scrollHeight - innerHeight; bar.hidden = h < innerHeight * 0.8; bar.style.setProperty("--p", h > 0 ? Math.min(1, scrollY / h) : 0); };
  document.body.append(bar); upd();
  addEventListener("scroll", () => { if (!tick) tick = requestAnimationFrame(upd); }, { passive: true });
  addEventListener("resize", upd);

  // Seasonal easter egg on the site's name: snow from 1 December to 6 January, a pumpkin from 24 to 31 October
  const brand = document.querySelector(".brand, .logo, header a[href='index.html'], header a[href='./']");
  const d = new Date(), mo = d.getMonth() + 1, day = d.getDate();
  const snow = mo === 12 || (mo === 1 && day <= 6), pumpkin = mo === 10 && day >= 24;
  if (brand && (snow || pumpkin)) {
    brand.classList.add("m-egg");
    let busy = false;
    const go = () => {
      if (busy) return; busy = true;
      if (snow) for (let k = 0; k < 7; k++) {
        const f = document.createElement("span"); f.className = "m-flake"; f.textContent = "❄"; f.setAttribute("aria-hidden", "true");
        f.style.cssText = `--x:${8 + Math.random() * 84}%;--s:${8 + Math.random() * 6}px;--t:${1100 + Math.random() * 700}ms;--w:${k * 70}ms;--dx:${Math.random() * 16 - 8}px`;
        brand.append(f); setTimeout(() => f.remove(), 2400);
      } else { const p = document.createElement("span"); p.className = "m-pump"; p.textContent = "🎃"; p.setAttribute("aria-hidden", "true"); brand.append(p); setTimeout(() => p.remove(), 1800); }
      setTimeout(() => (busy = false), 1400);
    };
    brand.addEventListener("pointerenter", go); brand.addEventListener("focus", go);
  }
})();
