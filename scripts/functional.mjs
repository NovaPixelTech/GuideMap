import { chromium } from "playwright-core";

const URL = process.env.GUIDEMAP_URL || "http://localhost:4173";
const browser = await chromium.launch({ channel: "msedge", headless: true });

let pass = 0;
let fail = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    pass += 1;
    console.log(`  ok  ${name}`);
  } else {
    fail += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function newPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text());
  });
  await page.goto(URL, { waitUntil: "networkidle" });
  return { context, page, errors };
}

/** Open the full-screen picker for a field and choose the first match. */
async function pickPlace(page, field, query) {
  await page.click(`#${field}Input`);
  await page.waitForSelector("#placePicker:not([hidden])", { timeout: 10000 });
  await page.fill("#pickerInput", query);
  await page.waitForSelector("#pickerResults .picker-item", { timeout: 25000 });
  await page.click("#pickerResults .picker-item");
  await page.waitForSelector("#placePicker", { state: "hidden", timeout: 5000 });
}

/* ---------------------------------------------------------
   Autocomplete + route flow
   --------------------------------------------------------- */
console.log("\n# Search, route comparison, mode switching");
{
  const { context, page, errors } = await newPage();

  await pickPlace(page, "start", "Eiffel Tower");
  check("start autocomplete fills input", (await page.inputValue("#startInput")).length > 3);

  await pickPlace(page, "end", "Louvre Museum");
  await page.waitForSelector("#startBtn:not([disabled])", { timeout: 45000 });

  const carTime = await page.locator('.mode-card[data-mode="car"] [data-time]').innerText();
  const walkTime = await page.locator('.mode-card[data-mode="walk"] [data-time]').innerText();
  check("car route has a duration", /\d/.test(carTime), carTime);
  check("walk route has a duration", /\d/.test(walkTime), walkTime);
  check("route panel is visible", await page.locator("#routePanel").isVisible());
  check("planner is in has-route state", (await page.locator("#planner").getAttribute("class"))?.includes("has-route"));

  await page.click('.mode-card[data-mode="walk"]');
  check(
    "walk mode updates summary",
    (await page.locator("#summaryMode").innerText()).toLowerCase().includes("foot"),
  );
  check(
    "walk mode updates CTA",
    (await page.locator("#startBtnText").innerText()).toLowerCase().includes("walking"),
  );
  check("selected walk card is pressed", (await page.locator('.mode-card[data-mode="walk"]').getAttribute("aria-pressed")) === "true");

  const beforeStart = await page.inputValue("#startInput");
  const beforeEnd = await page.inputValue("#endInput");
  await page.click("#swapBtn");
  await page.waitForTimeout(300);
  check("swap exchanges fields", (await page.inputValue("#startInput")) === beforeEnd && (await page.inputValue("#endInput")) === beforeStart);
  await page.waitForSelector("#startBtn:not([disabled])", { timeout: 45000 });
  check("swap reloads routes", await page.locator("#startBtn").isEnabled());

  await page.click("#clearEndBtn");
  check("clear empties destination", (await page.inputValue("#endInput")) === "");
  check("clear hides route panel", await page.locator("#routePanel").isHidden());
  check("clear disables start", await page.locator("#startBtn").isDisabled());
  check("clear removes has-route", !(await page.locator("#planner").getAttribute("class"))?.includes("has-route"));

  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   Current-location default + readable suggestions
   --------------------------------------------------------- */
console.log("\n# Current-location default and suggestion readability");
{
  const { context, page, errors } = await newPage({
    permissions: ["geolocation"],
    geolocation: { latitude: 48.8584, longitude: 2.2945 },
  });

  await page.waitForFunction(
    () => document.querySelector("#startInput")?.value === "My location",
    { timeout: 20000 }
  );
  check("start defaults to current location", (await page.inputValue("#startInput")) === "My location");
  check(
    "current location is marked in the field",
    (await page.locator("#startInput").getAttribute("class"))?.includes("has-current")
  );

  await page.click("#endInput");
  await page.waitForSelector("#placePicker:not([hidden])", { timeout: 5000 });
  await page.fill("#pickerInput", "Louvre Museum");
  await page.waitForSelector("#pickerResults .picker-item", { timeout: 25000 });
  const pickerFit = await page.evaluate(() => {
    const panel = document.querySelector(".picker-panel").getBoundingClientRect();
    const results = document.querySelector("#pickerResults");
    const name = document.querySelector("#pickerResults .picker-name");
    const detail = document.querySelector("#pickerResults .picker-detail");
    return {
      panelH: Math.round(panel.height),
      vh: window.innerHeight,
      nameClipped: name.scrollWidth > name.clientWidth + 1 || name.scrollHeight > name.clientHeight + 1,
      detailClipped: detail.scrollWidth > detail.clientWidth + 1 || detail.scrollHeight > detail.clientHeight + 1,
      scrollable: getComputedStyle(results).overflowY === "auto",
    };
  });
  const nameSize = await page.$eval(
    "#pickerResults .picker-name",
    (el) => parseFloat(getComputedStyle(el).fontSize)
  );
  const detailSize = await page.$eval(
    "#pickerResults .picker-detail",
    (el) => parseFloat(getComputedStyle(el).fontSize)
  );
  check("place picker fills the viewport", pickerFit.panelH >= pickerFit.vh * 0.72, JSON.stringify(pickerFit));
  check("suggestion names are never clipped", !pickerFit.nameClipped);
  check("suggestion details are never clipped", !pickerFit.detailClipped);
  check("suggestion list scrolls", pickerFit.scrollable);
  check("suggestion names are easier to read", nameSize >= 15, `${nameSize}px`);
  check("suggestion details are easier to read", detailSize >= 12, `${detailSize}px`);
  await page.click("#pickerResults .picker-item");
  await page.waitForSelector("#placePicker", { state: "hidden", timeout: 5000 });

  await page.click("#startInput");
  await page.waitForSelector("#placePicker:not([hidden])", { timeout: 5000 });
  check("current-location shortcut is offered for the start", await page.locator("#pickerCurrent").isVisible());
  await page.keyboard.press("Escape");
  await page.waitForSelector("#placePicker", { state: "hidden", timeout: 5000 });

  await page.click("#endInput");
  await page.waitForSelector("#placePicker:not([hidden])", { timeout: 5000 });
  check("current-location shortcut is hidden for the destination", await page.locator("#pickerCurrent").isHidden());
  await page.keyboard.press("Escape");
  await page.waitForSelector("#placePicker", { state: "hidden", timeout: 5000 });

  await pickPlace(page, "start", "Eiffel Tower");
  check("start can be overridden by search", (await page.inputValue("#startInput")).includes("Eiffel"));
  check(
    "override clears the current-location marker",
    !(await page.locator("#startInput").getAttribute("class"))?.includes("has-current")
  );

  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   Position icon matches car vs. walking route
   --------------------------------------------------------- */
console.log("\n# Route-line position icon matches the mode");
{
  const { context, page, errors } = await newPage();
  await page.click("#sampleBtn");
  await page.waitForSelector("#startBtn:not([disabled])", { timeout: 45000 });

  await page.click('.mode-card[data-mode="walk"]');
  await page.click("#demoBtn");
  await page.waitForSelector("#navScreen:not([hidden])", { timeout: 10000 });
  check("walking route draws the walker", (await page.locator("#roadCanvas").getAttribute("data-mode")) === "walk");
  await page.click("#navBackBtn");
  await page.waitForSelector("#navScreen", { state: "hidden", timeout: 10000 });

  await page.click('.mode-card[data-mode="car"]');
  await page.click("#demoBtn");
  await page.waitForSelector("#navScreen:not([hidden])", { timeout: 10000 });
  check("driving route draws the car", (await page.locator("#roadCanvas").getAttribute("data-mode")) === "car");
  await page.click("#navBackBtn");
  await page.waitForSelector("#navScreen", { state: "hidden", timeout: 10000 });

  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   About modal + keyboard
   --------------------------------------------------------- */
console.log("\n# About modal and keyboard");
{
  const { context, page, errors } = await newPage();
  await page.click("#aboutBtn");
  await page.waitForTimeout(150);
  check("modal opens", await page.locator("#aboutModal").isVisible());
  check("focus moves into modal", (await page.evaluate(() => document.activeElement?.id)) === "aboutCloseBtn");
  await page.keyboard.press("Escape");
  check("Escape closes modal", await page.locator("#aboutModal").isHidden());
  check("focus returns to trigger", (await page.evaluate(() => document.activeElement?.id)) === "aboutBtn");
  await page.click("#aboutBtn");
  await page.locator(".modal-backdrop").click({ position: { x: 8, y: 8 } });
  check("backdrop closes modal", await page.locator("#aboutModal").isHidden());
  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   Demo navigation, alerts, arrival, sound toggles
   --------------------------------------------------------- */
console.log("\n# Demo navigation, 500 m alert, arrival");
{
  const { context, page, errors } = await newPage();
  await page.click("#sampleBtn");
  await page.waitForSelector("#startBtn:not([disabled])", { timeout: 45000 });
  await page.click("#demoBtn");
  await page.waitForSelector("#navScreen:not([hidden])", { timeout: 10000 });

  check("nav screen visible", await page.locator("#navScreen").isVisible());
  check("body navigating", (await page.locator("body").getAttribute("class"))?.includes("navigating"));
  check("demo chip visible", await page.locator("#navDemoChip").isVisible());
  check("planner hidden from a11y", (await page.locator("#navScreen").getAttribute("aria-hidden")) === "false");

  const soundBefore = await page.locator("#soundBtn").getAttribute("aria-pressed");
  await page.click("#soundBtn");
  const soundAfter = await page.locator("#soundBtn").getAttribute("aria-pressed");
  check("sound toggle flips", soundBefore !== soundAfter, `${soundBefore} -> ${soundAfter}`);
  await page.click("#soundBtn");

  const voiceBefore = await page.locator("#voiceBtn").getAttribute("aria-pressed");
  await page.click("#voiceBtn");
  const voiceAfter = await page.locator("#voiceBtn").getAttribute("aria-pressed");
  check("voice toggle flips", voiceBefore !== voiceAfter, `${voiceBefore} -> ${voiceAfter}`);
  await page.click("#voiceBtn");

  const rotor = await page.locator("#greenArrowRotor").getAttribute("style");
  check("green arrow has a rotation", /rotate\(/.test(rotor || ""), rotor || "none");

  await page.waitForSelector("#turnAlert:not([hidden])", { timeout: 45000 });
  check("alert banner appears", await page.locator("#turnAlert").isVisible());
  const alertTitle = await page.locator("#alertTitle").innerText();
  check("alert text has distance", /\d/.test(alertTitle), alertTitle);
  check("nav screen alert class", (await page.locator("#navScreen").getAttribute("class"))?.includes("is-alert"));
  check("next dial turns red", (await page.locator("#nextDial").getAttribute("class"))?.includes("tone-red"));
  check(
    "alert distance is under 500 m",
    (() => {
      const match = alertTitle.match(/(\d+(?:\.\d+)?)\s*(m|km)/i);
      if (!match) return false;
      const value = Number(match[1]) * (match[2].toLowerCase() === "km" ? 1000 : 1);
      return value <= 500;
    })(),
    alertTitle,
  );

  await page.waitForSelector("#arrival:not([hidden])", { timeout: 120000 });
  check("arrival overlay appears", await page.locator("#arrival").isVisible());
  check("arrival title says destination reached", /destination reached/i.test(await page.locator("#arrivalTitle").innerText()));
  check("arrival kicker confirms completion", /journey complete/i.test(await page.locator(".arrival-kicker").innerText()));
  check("arrival names destination", (await page.locator("#arrivalDest").innerText()).toLowerCase().includes("louvre"));
  check("arrival has distance", /\d/.test(await page.locator("#arrivalDist").innerText()));

  await page.click("#arrivalDoneBtn");
  check("Done closes arrival", await page.locator("#arrival").isHidden());
  check("Done closes nav", await page.locator("#navScreen").isHidden());
  check("Done restores planner", await page.locator("#routePanel").isVisible());
  check("body no longer navigating", !(await page.locator("body").getAttribute("class"))?.includes("navigating"));
  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   Realtime reroute when the driver leaves the route
   --------------------------------------------------------- */
console.log("\n# Realtime reroute when off course");
{
  const { context, page, errors } = await newPage({
    permissions: ["geolocation"],
    geolocation: { latitude: 48.8584, longitude: 2.2945 },
  });
  await page.click("#sampleBtn");
  await page.waitForSelector("#startBtn:not([disabled])", { timeout: 45000 });
  check("recalc pill starts hidden", await page.locator("#recalcPill").isHidden());

  await page.click("#startBtn");
  await page.waitForSelector("#navScreen:not([hidden])", { timeout: 15000 });
  check("live navigation starts with GPS", await page.locator("#navDemoChip").isHidden());

  let sawPill = false;
  let pillText = "";
  for (let i = 0; i < 12; i += 1) {
    await context.setGeolocation({ latitude: 48.872 + i * 0.0004, longitude: 2.2945 });
    await page.waitForTimeout(450);
    const pill = await page.evaluate(() => {
      const node = document.querySelector("#recalcPill");
      return {
        visible: node && !node.hidden,
        text: document.querySelector("#recalcText")?.textContent || "",
      };
    });
    if (pill.visible) {
      sawPill = true;
      if (pill.text) pillText = pill.text;
      if (/updated/i.test(pill.text)) break;
    }
  }
  check("reroute pill appears when off route", sawPill);
  check("reroute applies a fresh route", /updated/i.test(pillText), pillText || "no status");

  await page.click("#navBackBtn");
  await page.waitForSelector("#navScreen", { state: "hidden", timeout: 5000 });
  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   GPS denied -> demo fallback
   --------------------------------------------------------- */
console.log("\n# GPS denied fallback");
{
  const { context, page, errors } = await newPage();
  await context.clearPermissions();
  await page.click("#sampleBtn");
  await page.waitForSelector("#startBtn:not([disabled])", { timeout: 45000 });
  await page.click("#startBtn");
  await page.waitForSelector("#navScreen:not([hidden])", { timeout: 15000 });
  check("nav starts without GPS", await page.locator("#navScreen").isVisible());
  check("fallback uses demo", await page.locator("#navDemoChip").isVisible());
  const toastText = await page.locator(".toast").last().innerText().catch(() => "");
  check("fallback explains itself", /demo/i.test(toastText), toastText);
  await page.click("#navBackBtn");
  check("End returns to planner", await page.locator("#navScreen").isHidden());
  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   Routing failure UI
   --------------------------------------------------------- */
console.log("\n# Routing failure UI");
{
  const { context, page, errors } = await newPage();
  await page.route(/routing\.openstreetmap\.de|router\.project-osrm\.org/, (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await page.click("#sampleBtn");
  await page.waitForSelector("#routeStatus.is-error", { timeout: 20000 });
  await page.waitForTimeout(300);
  check("failure shows error status", (await page.locator("#routeStatus").getAttribute("class"))?.includes("is-error"));
  check("failure disables start", await page.locator("#startBtn").isDisabled());
  check("failure marks cards unavailable", (await page.locator('.mode-card[data-mode="car"] [data-dist]').innerText()).toLowerCase().includes("unavailable"));
  check("failure shows an error toast", (await page.locator('.toast[data-type="error"]').count()) > 0);
  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   Geocoding failure UI
   --------------------------------------------------------- */
console.log("\n# Geocoding failure UI");
{
  const { context, page, errors } = await newPage();
  await page.route(/nominatim\.openstreetmap\.org/, (route) => route.fulfill({ status: 500, body: "" }));
  await page.click("#endInput");
  await page.waitForSelector("#placePicker:not([hidden])", { timeout: 5000 });
  await page.fill("#pickerInput", "Somewhere far");
  await page.waitForTimeout(2000);
  const text = await page.locator("#pickerResults").innerText().catch(() => "");
  check("search failure message shown", /unavailable/i.test(text), text.replace(/\s+/g, " "));
  await page.keyboard.press("Escape");
  check("no runtime errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* ---------------------------------------------------------
   HUD overlap + visibility at all sizes
   --------------------------------------------------------- */
console.log("\n# Layout: key elements inside viewport");
{
  const sizes = [
    [1440, 900],
    [1280, 720],
    [390, 844],
    [360, 740],
    [844, 390],
  ];
  for (const [width, height] of sizes) {
    const { context, page, errors } = await newPage({ viewport: { width, height } });
    await page.click("#sampleBtn");
    await page.waitForSelector("#startBtn:not([disabled])", { timeout: 45000 });
    const plannerOk = await page.evaluate(() => {
      const panel = document.querySelector(".planner-inner");
      const cta = document.querySelector("#startBtn").getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      return {
        noOverflow: panel.scrollWidth <= panel.clientWidth + 1,
        ctaVisible: cta.top >= p.top - 1 && cta.bottom <= p.bottom + 1,
        docNoOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
      };
    });
    check(`${width}x${height}: no planner overflow`, plannerOk.noOverflow);
    check(`${width}x${height}: start button visible`, plannerOk.ctaVisible);
    check(`${width}x${height}: no page overflow`, plannerOk.docNoOverflow);

    await page.click("#demoBtn");
    await page.waitForSelector("#navScreen:not([hidden])", { timeout: 10000 });
    await page.waitForTimeout(600);
    const navOk = await page.evaluate(() => {
      const stage = document.querySelector(".nav-stage").getBoundingClientRect();
      const lane = document.querySelector(".nav-lane").getBoundingClientRect();
      const fan = document.querySelector(".nav-fan").getBoundingClientRect();
      const now = document.querySelector(".nav-now").getBoundingClientRect();
      const next = document.querySelector(".nav-next").getBoundingClientRect();
      const top = document.querySelector(".nav-top").getBoundingClientRect();
      return {
        stageInView: stage.top >= -1 && stage.bottom <= window.innerHeight + 1,
        splitLeftRight: lane.right <= fan.left + 1,
        laneInView: lane.left >= -1 && lane.right <= window.innerWidth + 1 && lane.bottom <= window.innerHeight + 1,
        fanInView: fan.right <= window.innerWidth + 1 && fan.bottom <= window.innerHeight + 1,
        twoThirds: now.height > next.height,
        nowAboveNext: now.bottom <= next.top + 1,
        mapVisible: lane.top >= top.bottom - 1,
        noOverflow:
          document.querySelector(".nav-stage").scrollWidth <= document.querySelector(".nav-stage").clientWidth + 1 &&
          document.querySelector(".nav-stage").scrollHeight <= document.querySelector(".nav-stage").clientHeight + 1,
      };
    });
    check(`${width}x${height}: stage inside viewport`, navOk.stageInView);
    check(`${width}x${height}: left route + right guidance split`, navOk.splitLeftRight);
    check(`${width}x${height}: route panel fits`, navOk.laneInView);
    check(`${width}x${height}: guidance panels fit`, navOk.fanInView);
    check(`${width}x${height}: now panel larger than next`, navOk.twoThirds);
    check(`${width}x${height}: now stacked above next`, navOk.nowAboveNext);
    check(`${width}x${height}: top bar clear of stage`, navOk.mapVisible);
    check(`${width}x${height}: stage content fits`, navOk.noOverflow);
    check(`${width}x${height}: no runtime errors`, errors.length === 0, errors.join(" | "));
    await context.close();
  }
}

await browser.close();
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (fail) {
  console.log(failures.map((f) => ` - ${f}`).join("\n"));
  process.exitCode = 1;
}
