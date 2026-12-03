"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../src/server");

let server;
let base;

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

test("GET /api/services returns services for a vehicle type", async () => {
  const res = await fetch(`${base}/api/services?vehicleType=EV`);
  assert.equal(res.status, 200);
  const services = await res.json();
  assert.ok(services.some((s) => s.id === "software-update"));
});

test("GET /api/slots returns slots", async () => {
  const res = await fetch(`${base}/api/slots?date=2026-11-16&vehicleType=Gas`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.open, true);
  assert.equal(body.slots.length, 9);
});

test("GET /api/slots returns 400 for bad input", async () => {
  const res = await fetch(`${base}/api/slots?date=bad&vehicleType=Gas`);
  assert.equal(res.status, 400);
});

test("POST /api/bookings creates a booking", async () => {
  const res = await fetch(`${base}/api/bookings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2026-11-16", time: "11:00", service: "brake-inspection", vehicleType: "Gas", customerName: "Jordan" }),
  });
  assert.equal(res.status, 201);
  const booking = await res.json();
  assert.equal(booking.customerName, "Jordan");
});

test("GET / serves the booking page", async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Dealer Service Booking/);
});

test("HTTP charging reservations enforce capacity and expose EV-only availability", async () => {
  const booking = {
    date: "2026-11-17", time: "09:00", service: "tire-rotation",
    vehicleType: "EV", customerName: "Sam", evCharging: true,
  };
  const reserve = (body) => fetch(`${base}/api/bookings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const responses = await Promise.all([reserve(booking), reserve(booking), reserve(booking)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 201, 409]);
  for (const res of responses) {
    const body = await res.json();
    if (res.status === 201) assert.equal(body.evCharging, true);
    else assert.match(body.error, /No EV charging bays left at 09:00/);
  }
  const res = await fetch(`${base}/api/slots?date=${booking.date}&vehicleType=EV`);
  assert.equal(res.status, 200);
  const { slots } = await res.json();
  assert.deepEqual(slots.find((s) => s.time === "09:00"), {
    time: "09:00", available: true, remaining: 2,
    evChargingRemaining: 0, evChargingAvailable: false,
  });
  assert.equal((await reserve({ ...booking, evCharging: false })).status, 201);
  assert.equal((await reserve({ ...booking, evCharging: undefined })).status, 201);
  assert.equal((await reserve({ ...booking, time: "10:00" })).status, 201);
  assert.equal((await reserve({ ...booking, date: "2026-11-18" })).status, 201);
  for (const vehicleType of ["Gas", "Hybrid"]) {
    const res = await fetch(`${base}/api/slots?date=${booking.date}&vehicleType=${vehicleType}`);
    const { slots } = await res.json();
    assert.deepEqual(slots.find((s) => s.time === "09:00"), {
      time: "09:00", available: false, remaining: 0,
    });
  }
});

test("HTTP charging validation returns clear 400 errors", async () => {
  const booking = {
    date: "2026-11-19", time: "09:00", service: "tire-rotation",
    vehicleType: "EV", customerName: "Sam", evCharging: true,
  };
  for (const invalid of [{ vehicleType: "Gas" }, { vehicleType: "Hybrid" }, { evCharging: "true" }, { evCharging: null }]) {
    const res = await fetch(`${base}/api/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...booking, ...invalid }),
    });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /EV charging is only available|evCharging must be a boolean/);
  }
});
