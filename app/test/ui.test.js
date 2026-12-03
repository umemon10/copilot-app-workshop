"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function loadPage() {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  const elements = {};
  function element() {
    return {
      value: "", checked: false, disabled: false, hidden: false,
      children: [], attributes: {}, handlers: {}, textContent: "",
      set innerHTML(value) { this.markup = value; this.children = []; },
      get innerHTML() { return this.markup || ""; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, handler) { this.handlers[name] = handler; },
      appendChild(child) { this.children.push(child); },
    };
  }
  for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    elements[match[1]] = element();
    elements[match[1]].hidden = /\bhidden\b/.test(match[0]);
  }
  elements.vehicleType.value = "Gas";
  elements.date.value = "2026-12-07";
  const requests = [];
  const state = { failSlots: false, pendingSlots: null };
  const context = vm.createContext({
    document: {
      getElementById: (id) => elements[id],
      createElement: element,
      querySelectorAll: () => elements.slots.children,
    },
    fetch: async (url, options) => {
      if (url === "/api/bookings") {
        const body = JSON.parse(options.body);
        requests.push(body);
        return { ok: true, json: async () => ({ ...body, id: 1 }) };
      }
      if (url.startsWith("/api/services")) {
        return { ok: true, json: async () => [{ id: "tire-rotation", name: "Tire rotation", durationMin: 30 }] };
      }
      if (state.pendingSlots) return state.pendingSlots;
      if (state.failSlots) throw new Error("Slots unavailable");
      const vehicleType = new URL(url, "http://localhost").searchParams.get("vehicleType");
      return {
        ok: true,
        json: async () => ({
          vehicleType, open: true,
          slots: [
            { time: "09:00", available: true, remaining: 2, evChargingRemaining: 0, evChargingAvailable: false },
            { time: "10:00", available: true, remaining: 3, evChargingRemaining: 1, evChargingAvailable: true },
            { time: "11:00", available: false, remaining: 0, evChargingRemaining: 2, evChargingAvailable: true },
          ],
        }),
      };
    },
  });
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
  await new Promise(setImmediate);
  return { elements, requests, state };
}

test("UI offers charging only for EVs and clears it when switching to Gas or Hybrid", async () => {
  const { elements: e } = await loadPage();
  assert.equal(e["ev-charging-option"].hidden, true);
  for (const vehicleType of ["Gas", "Hybrid"]) {
    e.vehicleType.value = "EV";
    await e.vehicleType.handlers.change();
    assert.equal(e["ev-charging-option"].hidden, false);
    e.evCharging.checked = true;
    e.vehicleType.value = vehicleType;
    await e.vehicleType.handlers.change();
    assert.equal(e["ev-charging-option"].hidden, true);
    assert.equal(e.evCharging.checked, false);
    assert.doesNotMatch(e.slots.children[0].innerHTML, /chargers/);
  }
});

test("UI shows remaining chargers and blocks full chargers only when charging is selected", async () => {
  const { elements: e, requests } = await loadPage();
  e.vehicleType.value = "EV";
  await e.vehicleType.handlers.change();
  assert.match(e.slots.children[0].innerHTML, /0 chargers left/);
  assert.match(e.slots.children[1].innerHTML, /1 chargers left/);
  assert.equal(e.slots.children[0].disabled, false);
  e.slots.children[0].handlers.click();
  assert.equal(e.submit.disabled, false);
  e.evCharging.checked = true;
  await e.evCharging.handlers.change();
  assert.equal(e.submit.disabled, true);
  assert.equal(e.slots.children[0].disabled, true);
  assert.equal(e.slots.children[1].disabled, false);
  assert.equal(e.slots.children[2].disabled, true);
  e.slots.children[1].handlers.click();
  assert.equal(e.slots.children[1].attributes["aria-pressed"], "true");
  await e["booking-form"].handlers.submit({ preventDefault() {} });
  assert.equal(requests[0].evCharging, true);
  assert.equal(requests[0].time, "10:00");
  assert.match(e.message.textContent, /EV charging bay reserved/);
  assert.equal(e.submit.disabled, true);
});

test("UI keeps non-charging booking payloads and confirmations unchanged", async () => {
  const { elements: e, requests } = await loadPage();
  e.slots.children[0].handlers.click();
  await e["booking-form"].handlers.submit({ preventDefault() {} });
  assert.equal(Object.hasOwn(requests[0], "evCharging"), false);
  assert.doesNotMatch(e.message.textContent, /charging/);
});

test("UI reports failed charging availability loads in the live region", async () => {
  const { elements: e, state } = await loadPage();
  state.failSlots = true;
  e.evCharging.checked = true;
  await e.evCharging.handlers.change();
  assert.equal(e.message.className, "err");
  assert.equal(e.message.textContent, "Slots unavailable");
  assert.equal(e.submit.disabled, true);
  assert.equal(e.slots.children.length, 0);
});

test("UI ignores an outdated slot response after the vehicle changes", async () => {
  const { elements: e, state } = await loadPage();
  let resolveSlots;
  state.pendingSlots = new Promise((resolve) => { resolveSlots = resolve; });
  e.vehicleType.value = "EV";
  const evChange = e.vehicleType.handlers.change();
  state.pendingSlots = null;
  e.vehicleType.value = "Gas";
  await e.vehicleType.handlers.change();
  resolveSlots({ ok: true, json: async () => ({
    vehicleType: "EV", open: true,
    slots: [{ time: "08:00", available: true, remaining: 4, evChargingRemaining: 2, evChargingAvailable: true }],
  }) });
  await evChange;
  assert.match(e.slots.children[0].innerHTML, /09:00/);
  assert.doesNotMatch(e.slots.children[0].innerHTML, /chargers/);
});
