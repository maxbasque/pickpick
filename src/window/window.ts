import { dirname } from "@std/path";
import { hardExit } from "../exit.ts";
import { logPath } from "../paths.ts";
import { setUpMenus } from "./cocoa.ts";
import { setIconName, setProgramName } from "./gtk.ts";
import { linkScript, Webview } from "./webview.ts";

// Ctrl+W / Ctrl+Q close the window on Linux; macOS has its menu bar.
const closeKeys = `
document.addEventListener("keydown", function (e) {
  if (e.ctrlKey && !e.altKey && (e.key === "w" || e.key === "q")) {
    e.preventDefault();
    window.appClose();
  }
});
`;

// openWindow starts the server in a worker, shows it in a native window, and
// ends the process when the window closes. It only returns by rejecting, if
// startup fails.
export function openWindow(): Promise<never> {
  const log = logPath();
  Deno.mkdirSync(dirname(log), { recursive: true });
  const worker = new Worker(new URL("../server_worker.ts", import.meta.url), { type: "module" });
  return new Promise((_, reject) => {
    worker.onerror = (e) => {
      e.preventDefault();
      reject(new Error(e.message));
    };
    worker.onmessage = (e: MessageEvent) => {
      if (e.data.type === "failed") return reject(new Error(e.data.message));
      // skip WebKit's exit-time teardown, which can hang (see hardExit)
      if (e.data.type === "stopped") hardExit(0);
      try {
        show(e.data.port);
      } catch (err) {
        return reject(err);
      }
      worker.postMessage({ cmd: "stop" });
      setTimeout(() => hardExit(0), 2000); // don't hang on a stuck shutdown
    };
    worker.postMessage({ cmd: "start", logPath: log });
  });
}

// show blocks until the window closes.
function show(port: number) {
  const mac = Deno.build.os === "darwin";
  if (!mac) setProgramName("pickpick");
  const w = new Webview();
  if (mac) setUpMenus();
  else {
    setIconName(w.window, "pickpick");
    w.bind("appClose", () => w.terminate());
    w.init(closeKeys);
  }
  w.title = "PickPick";
  w.setSize(1100, 800);
  w.init(linkScript);
  w.navigate(`http://127.0.0.1:${port}/`);
  w.run();
}
