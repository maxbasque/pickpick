// The page's URL holds the whole request. Changing it means fetching a new
// piece of HTML from the server, which does all the rendering and escaping.

const $ = (sel) => document.querySelector(sel);
const say = (text) => ($("#status").textContent = text);

async function request(url, options) {
  const resp = await fetch(url, options);
  if (!resp.ok) throw new Error((await resp.text()).trim() || "HTTP " + resp.status);
  return resp;
}
const post = (url) => request(url, { method: "POST" });

// later returns fn, run once calls to it have paused for ms.
function later(ms, fn) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// posters fade in once they've arrived, rather than popping in line by line
function settle(root) {
  for (const img of root.querySelectorAll("img.poster")) {
    if (img.complete) continue;
    img.classList.add("waiting");
    const done = () => img.classList.remove("waiting");
    img.addEventListener("load", done, { once: true });
    img.addEventListener("error", done, { once: true });
  }
}
settle(document);

// ghosts stand in for picks while the first ones load
const ghosts = () => '<div class="ghost" aria-hidden="true"><i></i><div><b></b><b></b><b></b></div></div>'.repeat(3);

// swap puts the server's HTML in target; a newer call cancels an older one.
// If it takes a moment, the page says it's working on it.
const inflight = new Map();
async function swap(target, url) {
  inflight.get(target)?.abort();
  const ctl = new AbortController();
  inflight.set(target, ctl);
  const el = $(target);
  const slow = setTimeout(() => {
    if (target !== "#panel") return;
    document.body.classList.add("busy");
    if (!el.querySelector(".pick, .ghost")) el.insertAdjacentHTML("beforeend", ghosts());
  }, 150);
  try {
    const text = await (await request(url, { signal: ctl.signal })).text();
    // only the picks that weren't there already make an entrance
    const before = new Set([...el.querySelectorAll(".pick")].map((p) => p.dataset.id));
    el.innerHTML = text;
    for (const p of el.querySelectorAll(".pick.fresh")) if (before.has(p.dataset.id)) p.classList.remove("fresh");
    settle(el);
    say("");
  } catch (err) {
    if (err.name !== "AbortError") say("That didn't work: " + err.message);
    el.querySelectorAll(".ghost").forEach((g) => g.remove());
  } finally {
    if (inflight.get(target) === ctl) {
      clearTimeout(slow);
      document.body.classList.remove("busy");
    }
  }
}

// toast says what just happened, with a way to take it back
let toastTimer;
function toast(text, undo) {
  const t = $("#toast");
  t.hidden = true;
  t.querySelector("span").textContent = text;
  t.querySelector("button").onclick = async () => {
    t.hidden = true;
    try {
      await undo();
    } catch (err) {
      say("That didn't work: " + err.message);
    }
  };
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 6000);
}

// leave folds a card away, then lets the list close over it
function leave(item) {
  return new Promise((resolve) => {
    item.style.maxHeight = item.offsetHeight + "px";
    item.classList.add("leaving");
    item.addEventListener("animationend", resolve, { once: true });
    setTimeout(resolve, 600);
  });
}

// ---- finding a movie ----------------------------------------------------------

const params = new URLSearchParams(location.search);

// refresh shows the picks for params. Asking something else starts again from
// the first page of picks, unless keep says not to.
function refresh(keep = false) {
  if (!keep) params.delete("n");
  const query = params.size > 0 ? "?" + params : "";
  history.replaceState(null, "", "/" + query);
  return swap("#panel", "/panel" + query);
}

const ask = $("#ask");
if (ask) {
  const options = $("#options");
  let found = [], active = -1, typed = 0;

  const close = () => {
    found = [];
    active = -1;
    options.hidden = true;
    ask.setAttribute("aria-expanded", "false");
    ask.removeAttribute("aria-activedescendant");
  };
  const highlight = (i) => {
    active = i;
    [...options.children].forEach((el, n) => el.setAttribute("aria-selected", String(n === i)));
    if (i < 0) return;
    ask.setAttribute("aria-activedescendant", "option-" + i);
    options.children[i].scrollIntoView({ block: "nearest" });
  };
  const choose = (i) => {
    const { kind, value } = found[i];
    if (!params.getAll(kind).includes(value)) params.append(kind, value);
    ask.value = "";
    typed++;
    close();
    refresh();
  };
  const lookUp = later(90, async () => {
    const mine = ++typed;
    const q = ask.value.trim();
    if (!q) return close();
    try {
      const list = await (await request("/suggest?" + new URLSearchParams({ q }))).json();
      if (mine !== typed) return; // typed more, or picked something, since
      found = list;
    } catch (err) {
      return say("That didn't work: " + err.message);
    }
    options.replaceChildren(...found.map((s, i) => {
      const li = document.createElement("li");
      li.id = "option-" + i;
      li.role = "option";
      const detail = document.createElement("span");
      detail.textContent = s.detail;
      li.append(s.label, detail);
      return li;
    }));
    if (found.length === 0) {
      const li = document.createElement("li");
      li.className = "none";
      li.textContent = "Nothing by that name";
      options.append(li);
    }
    options.hidden = false;
    ask.setAttribute("aria-expanded", "true");
    highlight(found.length > 0 ? 0 : -1);
  });

  ask.addEventListener("input", lookUp);
  ask.addEventListener("blur", close);
  ask.addEventListener("keydown", (e) => {
    if (e.key === "Backspace" && ask.value === "") {
      const chips = document.querySelectorAll(".chip");
      chips[chips.length - 1]?.click();
    }
    if (found.length === 0) return;
    if (e.key === "ArrowDown") highlight((active + 1) % found.length);
    else if (e.key === "ArrowUp") highlight((active - 1 + found.length) % found.length);
    else if (e.key === "Enter") choose(active);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
  });
  // mousedown, because a click would blur the box and close the list first
  options.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const i = [...options.children].indexOf(e.target.closest("[role=option]"));
    if (i >= 0) choose(i);
  });

  const filters = $("#filters");
  // a slider at its end, or a choice of "any", sets no limit
  filters.addEventListener("input", later(250, () => {
    for (const el of filters.elements) {
      if (!el.name || (el.type === "radio" && !el.checked)) continue;
      const v = el.value;
      if (v === "" || v === "any" || v === el.dataset.any) params.delete(el.name);
      else params.set(el.name, v);
    }
    refresh();
  }));
  filters.addEventListener("input", (e) => {
    const slider = e.target.closest(".slider");
    if (slider) showSlider(slider, e.target);
  });
  // presets set the slider; pressing the one that's on lets go of it
  filters.addEventListener("click", (e) => {
    const b = e.target.closest(".presets button");
    if (!b) return;
    const slider = b.closest(".slider");
    const [lo, hi] = slider.querySelectorAll("input");
    const on = b.getAttribute("aria-pressed") === "true";
    if (b.dataset.rating) lo.value = on ? lo.dataset.any : b.dataset.rating;
    else {
      lo.value = on ? lo.dataset.any : b.dataset.from;
      hi.value = on ? hi.dataset.any : b.dataset.to;
    }
    showSlider(slider);
    filters.dispatchEvent(new Event("input", { bubbles: true }));
  });
  filters.querySelectorAll(".slider").forEach((s) => showSlider(s));
  $("#filters").addEventListener("submit", (e) => e.preventDefault());

  $("#panel").addEventListener("click", (e) => {
    const more = e.target.closest("#more-picks");
    if (more) {
      more.disabled = true;
      params.set("n", more.dataset.n);
      return refresh(true);
    }
    // a word on a card: add it to the request and go back up to see the new picks
    const tag = e.target.closest("[data-add]");
    if (tag) {
      if (!params.getAll(tag.dataset.add).includes(tag.dataset.value)) params.append(tag.dataset.add, tag.dataset.value);
      scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return refresh();
    }
    const chip = e.target.closest(".chip");
    if (!chip) return;
    params.delete(chip.dataset.kind, chip.dataset.value);
    ask.focus();
    refresh();
  });
  $("#panel").addEventListener("change", (e) => {
    if (e.target.name !== "all") return;
    if (e.target.checked) params.set("all", "1");
    else params.delete("all");
    refresh();
  });
}

// showSlider keeps a slider's two ends in order, colours the part between them,
// and says what it means. The wording matches rangeText in templates.ts.
function showSlider(slider, moved) {
  const [lo, hi] = slider.querySelectorAll("input");
  const kind = slider.dataset.kind;
  if (hi && Number(lo.value) > Number(hi.value)) {
    if (moved === hi) lo.value = hi.value;
    else hi.value = lo.value;
  }
  const at = (el) => ((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100 + "%";
  const track = slider.querySelector(".track");
  track.style.setProperty("--lo", at(lo));
  track.style.setProperty("--hi", hi ? at(hi) : "100%");
  // when both ends meet at the top, the lower one has to be the one on top to be draggable
  if (hi) lo.style.zIndex = Number(lo.value) > (Number(lo.min) + Number(lo.max)) / 2 ? "2" : "";
  const a = Number(lo.value), b = hi ? Number(hi.value) : 0;
  let text;
  if (kind === "rating") text = a > Number(lo.dataset.any) ? `${a.toFixed(1)} or more` : "Any rating";
  else {
    const unit = kind === "years" ? "" : " min";
    const low = a > Number(lo.dataset.any), high = b < Number(hi.dataset.any);
    if (low && high) text = a === b ? `${a}${unit}` : `${a}–${b}${unit}`;
    else if (low) text = kind === "years" ? `${a} on` : `${a}${unit} or more`;
    else if (high) text = `up to ${b}${unit}`;
    else text = kind === "years" ? "Any year" : "Any length";
  }
  slider.querySelector("output").textContent = text;
  for (const p of slider.querySelectorAll(".presets button")) {
    const on = p.dataset.rating ? Number(p.dataset.rating) === a : Number(p.dataset.from) === a && Number(p.dataset.to) === b;
    p.setAttribute("aria-pressed", String(on));
  }
}

// ---- the IMDb rating, blurred until clicked ---------------------------------------

document.addEventListener("click", (e) => {
  const b = e.target.closest(".imdb");
  if (!b) return;
  const shown = b.getAttribute("aria-pressed") !== "true";
  b.setAttribute("aria-pressed", String(shown));
  b.setAttribute("aria-label", shown ? "Hide the IMDb rating" : "Show the IMDb rating");
  // the number isn't on the page until asked for: a smudge of it could be read
  const n = b.querySelector("b");
  n.textContent = shown ? b.dataset.rating : "0.0";
  n.toggleAttribute("aria-hidden", !shown);
});

// ---- seen, liked, don't suggest -------------------------------------------------

document.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-do]");
  if (!button) return;
  const item = button.closest("[data-id]");
  const pressed = (what) => item.querySelector(`[data-do=${what}]`).getAttribute("aria-pressed") === "true";
  const wasSeen = pressed("seen");
  let action = button.dataset.do;
  if (action === "seen" && wasSeen) action = "unseen";
  if (action === "liked" && pressed("liked")) action = "seen"; // still seen, just not liked
  try {
    await post(`/movie/${item.dataset.id}/${action}`);
  } catch (err) {
    return say("That didn't work: " + err.message);
  }
  const title = item.querySelector("h2 a")?.textContent ?? "That one";
  const onPicks = item.closest("#panel");
  const drawn = item.closest("#surprise-results");
  if (action === "dismiss") {
    if (onPicks || drawn) await leave(item);
    if (onPicks) refresh(true);
    else item.remove();
    return toast(`${title} won't be suggested again.`, async () => {
      await post(`/movie/${item.dataset.id}/undismiss`);
      if (onPicks) await refresh(true);
      else location.reload();
    });
  }
  const seen = action !== "unseen";
  item.querySelector("[data-do=seen]").setAttribute("aria-pressed", String(seen));
  item.querySelector("[data-do=liked]").setAttribute("aria-pressed", String(action === "liked"));
  const count = $("#seen-count");
  if (count) count.textContent = Number(count.textContent) + Number(seen) - Number(wasSeen);
  // under "New to me", a movie you've seen makes room for another
  else if (onPicks && params.get("mode") === "new" && seen && !wasSeen) {
    await leave(item);
    refresh(true);
    toast(`${title} is marked as seen.`, async () => {
      await post(`/movie/${item.dataset.id}/unseen`);
      await refresh(true);
    });
  }
});

// ---- surprise me ------------------------------------------------------------------

// The quiz shows one question at a time; answering moves on, and the last
// answer spins. Without the script it's one ordinary form.
const quiz = $("#quiz");
if (quiz) {
  const steps = [...quiz.querySelectorAll(".step")];
  let at = 0;
  const show = (i) => {
    at = i;
    steps.forEach((s, n) => s.classList.toggle("current", n === i));
    steps[i].querySelector(":checked, input")?.focus({ preventScroll: true });
  };
  quiz.classList.add("stepped");
  show(0);
  quiz.addEventListener("change", (e) => {
    if (e.target.type !== "radio") return;
    // a moment to see the choice light up
    setTimeout(() => (at < steps.length - 1 ? show(at + 1) : quiz.requestSubmit()), 180);
  });
  quiz.addEventListener("click", (e) => {
    if (e.target.closest(".back")) show(at - 1);
  });
}

// a word on a drawn card opens the full search with it added
$("#surprise-results")?.addEventListener("click", (e) => {
  const tag = e.target.closest("[data-add]");
  if (!tag) return;
  const p = new URLSearchParams(e.currentTarget.dataset.base);
  p.append(tag.dataset.add, tag.dataset.value);
  location.href = "/?" + p;
});

// the import can take a few seconds while TMDB is asked about stragglers
$("#lb")?.addEventListener("submit", (e) => {
  const button = e.target.querySelector("button");
  button.disabled = true;
  button.textContent = "Importing…";
});

$("#seen-search")?.addEventListener("input", later(120, (e) => {
  const q = e.target.value.trim();
  swap("#seen-list", "/seen/list" + (q ? "?" + new URLSearchParams({ q }) : ""));
}));
$("#seen-list")?.addEventListener("click", async (e) => {
  const more = e.target.closest("#more");
  if (!more) return;
  more.disabled = true;
  try {
    const text = await (await request("/seen/list?page=" + more.dataset.page)).text();
    more.remove();
    $("#seen-list").insertAdjacentHTML("beforeend", text);
  } catch (err) {
    more.disabled = false;
    say("That didn't work: " + err.message);
  }
});

// ---- settings -------------------------------------------------------------------

const ingest = $("#ingest");
if (ingest) {
  const watch = async () => {
    while (ingest.querySelector("[data-running]")) {
      await new Promise((r) => setTimeout(r, 1000));
      await swap("#ingest", "/ingest");
      if (!ingest.querySelector("[data-running], .error")) location.href = ingest.dataset.after ?? "/";
    }
  };
  ingest.addEventListener("click", async (e) => {
    if (!e.target.closest("#build")) return;
    await post("/ingest").catch((err) => say("That didn't work: " + err.message));
    await swap("#ingest", "/ingest");
    watch();
  });
  watch();
  $("#tmdb")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await request("/tmdb", { method: "POST", body: new URLSearchParams(new FormData(e.target)) });
    } catch (err) {
      return say("That didn't work: " + err.message);
    }
    e.target.reset();
    scrollTo(0, 0);
    await swap("#ingest", "/ingest");
    watch();
  });
  $("#restore")?.addEventListener("click", async () => {
    await post("/restore");
    location.reload();
  });
}

// ---- back to the top ------------------------------------------------------------

{
  const top = document.getElementById("top");
  if (top) {
    top.hidden = false;
    const update = () => top.classList.toggle("on", scrollY > innerHeight * 0.8);
    addEventListener("scroll", update, { passive: true });
    update();
    top.addEventListener("click", () => {
      scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      top.blur();
    });
  }
}
