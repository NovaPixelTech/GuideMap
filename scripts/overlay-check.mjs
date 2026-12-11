import { chromium } from "playwright-core";

const URL = process.env.GUIDEMAP_URL || "http://localhost:4173";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const sizes = [
  [1440, 900, "desktop"],
  [390, 844, "mobile"],
  [360, 740, "small mobile"],
  [844, 390, "landscape phone"],
];

let fail = 0;
function check(label, ok, detail = "") {
  if (!ok) fail += 1;
  console.log(`${ok ? "  ok " : "FAIL "} ${label}${detail ? ` — ${detail}` : ""}`);
}

for (const [width, height, name] of sizes) {
  console.log(`\n# ${name} ${width}x${height}`);
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForTimeout(900);

  // Suggestions stay inside the viewport.
  await page.fill("#endInput", "Paris");
  await page.waitForSelector("#endSuggest .suggest-item", { timeout: 20000 });
  await page.waitForTimeout(600);
  const suggest = await page.evaluate(() => {
    const box = document.querySelector("#endSuggest").getBoundingClientRect();
    return {
      left: Math.round(box.left),
      right: Math.round(box.right),
      top: Math.round(box.top),
      bottom: Math.round(box.bottom),
      items: document.querySelectorAll("#endSuggest .suggest-item").length,
      docWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  check("suggestions inside viewport", suggest.left >= -1 && suggest.right <= suggest.innerWidth + 1 && suggest.top >= -1 && suggest.bottom <= suggest.vh + 1, JSON.stringify(suggest));
  check("suggestions do not widen page", suggest.docWidth <= suggest.innerWidth + 1);
  await page.keyboard.press("Escape");

  // Modal fits and can scroll if needed.
  await page.click("#aboutBtn");
  await page.waitForTimeout(350);
  const modal = await page.evaluate(() => {
    const card = document.querySelector(".modal-card");
    const r = card.getBoundingClientRect();
    const close = document.querySelector("#aboutCloseBtn").getBoundingClientRect();
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      left: Math.round(r.left),
      right: Math.round(r.right),
      vh: window.innerHeight,
      vw: window.innerWidth,
      scrollable: card.scrollHeight > card.clientHeight,
      closeVisible: close.top >= r.top && close.right <= r.right,
    };
  });
  check("modal fits vertically", modal.top >= 0 && modal.bottom <= modal.vh + 1, JSON.stringify(modal));
  check("modal fits horizontally", modal.left >= 0 && modal.right <= modal.vw + 1);
  check("modal close button visible", modal.closeVisible);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);

  // Arrival card fits (forced visible, no navigation needed).
  const arrival = await page.evaluate(() => {
    const overlay = document.querySelector("#arrival");
    overlay.hidden = false;
    document.querySelector("#arrivalDest").textContent =
      "Louvre Museum, Rue de Rivoli, 75001 Paris, France";
    document.querySelector("#arrivalDist").textContent = "4.3 km";
    document.querySelector("#arrivalTime").textContent = "11 min";
    const card = document.querySelector(".arrival-card");
    const r = card.getBoundingClientRect();
    const done = document.querySelector("#arrivalDoneBtn").getBoundingClientRect();
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      left: Math.round(r.left),
      right: Math.round(r.right),
      vh: window.innerHeight,
      vw: window.innerWidth,
      scrollable: card.scrollHeight > card.clientHeight,
      doneVisible: done.top >= r.top && done.bottom <= r.bottom + 1,
    };
  });
  check("arrival card fits vertically", arrival.top >= 0 && arrival.bottom <= arrival.vh + 1, JSON.stringify({ ...arrival, scrollable: undefined }));
  check("arrival card fits horizontally", arrival.left >= 0 && arrival.right <= arrival.vw + 1);
  check("arrival Done visible", arrival.doneVisible || arrival.scrollable);

  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

await browser.close();
console.log(`\n${fail === 0 ? "ALL OVERLAY CHECKS PASSED" : `${fail} OVERLAY CHECKS FAILED`}`);
if (fail) process.exitCode = 1;
