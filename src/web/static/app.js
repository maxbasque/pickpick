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

// swap puts the server's HTML in target; a newer call cancels an older one.
const inflight = new Map();
async function swap(target, url) {
  inflight.get(target)?.abort();
  const ctl = new AbortController();
  inflight.set(target, ctl);
  try {
    $(target).innerHTML = await (await request(url, { signal: ctl.signal })).text();
    say("");
  } catch (err) {
    if (err.name !== "AbortError") say("That didn't work: " + err.message);
  }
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

  $("#filters").addEventListener("input", later(250, () => {
    for (const [k, v] of new FormData($("#filters"))) {
      // half a year typed isn't a year yet
      const usable = k === "mode" ? v !== "any" : /^\d+$/.test(v) && (k === "min" || k === "max" || v.length === 4);
      if (usable) params.set(k, v);
      else params.delete(k);
    }
    refresh();
  }));
  $("#filters").addEventListener("submit", (e) => e.preventDefault());

  $("#panel").addEventListener("click", (e) => {
    const more = e.target.closest("#more-picks");
    if (more) {
      more.disabled = true;
      params.set("n", more.dataset.n);
      return refresh(true);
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
  if (action === "dismiss") return refresh();
  const seen = action !== "unseen";
  item.querySelector("[data-do=seen]").setAttribute("aria-pressed", String(seen));
  item.querySelector("[data-do=liked]").setAttribute("aria-pressed", String(action === "liked"));
  const count = $("#seen-count");
  if (count) count.textContent = Number(count.textContent) + Number(seen) - Number(wasSeen);
  // under "New to me", a movie you've seen makes room for another
  else if (params.get("mode") === "new") refresh();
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
