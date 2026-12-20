// Live search: fetch the results fragment as you type. Without this script the
// form still works, as a normal page load.
const form = document.querySelector("#search");
const results = document.querySelector("#results");
let timer, inflight;

async function update() {
  const q = form.q.value.trim();
  inflight?.abort();
  const ctl = (inflight = new AbortController());
  const query = q ? "?" + new URLSearchParams({ q }) : "";
  try {
    const resp = await fetch("/results" + query, { signal: ctl.signal });
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    results.innerHTML = await resp.text(); // escaped by the server's templates
    history.replaceState(null, "", "/" + query);
  } catch (err) {
    if (err.name !== "AbortError") results.textContent = "Search failed. Try again.";
  }
}

form.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(update, 120);
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  clearTimeout(timer);
  update();
});
