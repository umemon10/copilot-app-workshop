"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  SERVICE_BAYS_PER_HOUR,
  BookingError,
  isValidDate,
  listServices,
  getSlots,
} = require("../src/slots");
const { createBookingStore } = require("../src/bookings");

const MONDAY = "2026-11-16";
const SUNDAY = "2026-11-15";

test("isValidDate accepts real dates and rejects bad input", () => {
  assert.equal(isValidDate(MONDAY), true);
  assert.equal(isValidDate("2026-02-30"), false);
  assert.equal(isValidDate("11/16/2026"), false);
  assert.equal(isValidDate(undefined), false);
});

test("listServices filters by vehicle type", () => {
  const ev = listServices("EV").map((s) => s.id);
  assert.ok(!ev.includes("oil-change"), "EVs do not get oil changes");
  assert.ok(ev.includes("software-update"));

  const gas = listServices("Gas").map((s) => s.id);
  assert.ok(gas.includes("oil-change"));
  assert.ok(!gas.includes("software-update"));
});

test("listServices rejects an unknown vehicle type", () => {
  assert.throws(() => listServices("Diesel"), BookingError);
});

test("getSlots returns hourly slots 08:00-16:00 with full capacity", () => {
  const { open, slots } = getSlots(MONDAY, "Gas");
  assert.equal(open, true);
  assert.equal(slots.length, 9);
  assert.equal(slots[0].time, "08:00");
  assert.equal(slots.at(-1).time, "16:00");
  assert.ok(slots.every((s) => s.available && s.remaining === SERVICE_BAYS_PER_HOUR));
});

test("getSlots is closed on Sundays", () => {
  assert.deepEqual(getSlots(SUNDAY, "EV"), { date: SUNDAY, vehicleType: "EV", open: false, slots: [] });
});

test("getSlots reduces capacity for existing bookings", () => {
  const bookings = [
    { date: MONDAY, time: "09:00" },
    { date: MONDAY, time: "09:00" },
    { date: "2026-11-17", time: "09:00" },
  ];
  const nine = getSlots(MONDAY, "Hybrid", bookings).slots.find((s) => s.time === "09:00");
  assert.equal(nine.remaining, SERVICE_BAYS_PER_HOUR - 2);
});

test("getSlots validates input", () => {
  assert.throws(() => getSlots("tomorrow", "Gas"), /YYYY-MM-DD/);
  assert.throws(() => getSlots(MONDAY, "Truck"), /vehicleType/);
});

test("booking store creates bookings and enforces capacity", () => {
  const store = createBookingStore();
  const base = { date: MONDAY, time: "10:00", service: "tire-rotation", vehicleType: "EV" };
  for (let i = 0; i < SERVICE_BAYS_PER_HOUR; i++) {
    const b = store.create({ ...base, customerName: `Customer ${i}` });
    assert.equal(b.id, i + 1);
  }
  assert.throws(() => store.create({ ...base, customerName: "One too many" }), /No bays left/);
});

test("booking store rejects services not offered for the vehicle type", () => {
  const store = createBookingStore();
  assert.throws(
    () => store.create({ date: MONDAY, time: "10:00", service: "oil-change", vehicleType: "EV", customerName: "Ana" }),
    /not available for EV/
  );
});

test("booking store requires a customer name", () => {
  const store = createBookingStore();
  assert.throws(
    () => store.create({ date: MONDAY, time: "10:00", service: "tire-rotation", vehicleType: "Gas", customerName: " " }),
    /customerName/
  );
});

test("EV slots track chargers independently by date and hour without changing non-EV slots", () => {
  const bookings = [
    { date: MONDAY, time: "09:00", evCharging: true },
    { date: MONDAY, time: "09:00", evCharging: false },
    { date: MONDAY, time: "09:00" },
    { date: MONDAY, time: "10:00", evCharging: true },
    { date: "2026-11-17", time: "09:00", evCharging: true },
  ];
  const slots = getSlots(MONDAY, "EV", bookings).slots;
  assert.deepEqual(slots.find((s) => s.time === "09:00"), {
    time: "09:00", available: true, remaining: 1,
    evChargingRemaining: 1, evChargingAvailable: true,
  });
  assert.equal(slots.find((s) => s.time === "08:00").evChargingRemaining, 2);
  for (const vehicleType of ["Gas", "Hybrid"]) {
    assert.deepEqual(getSlots(MONDAY, vehicleType, bookings).slots[0], {
      time: "08:00", available: true, remaining: 4,
    });
  }
});

test("charging reservations stop at two without consuming capacity on rejection", () => {
  const store = createBookingStore();
  const base = {
    date: MONDAY, time: "09:00", service: "tire-rotation",
    vehicleType: "EV", customerName: "Ana", evCharging: true,
  };
  assert.equal(store.create(base).evCharging, true);
  store.create(base);
  assert.throws(() => store.create(base), {
    name: "BookingError", status: 409, message: "No EV charging bays left at 09:00",
  });
  assert.equal(store.all().length, 2);
  assert.equal(store.create({ ...base, evCharging: false }).id, 3);
  store.create({ ...base, vehicleType: "Gas", evCharging: undefined });
  assert.throws(() => store.create({ ...base, evCharging: false }), {
    name: "BookingError", status: 409, message: "No bays left at 09:00",
  });
  assert.equal(store.create({ ...base, time: "10:00" }).evCharging, true);
  assert.equal(store.create({ ...base, date: "2026-11-17" }).evCharging, true);
});

test("free chargers do not allow booking a full service slot", () => {
  const store = createBookingStore();
  const base = {
    date: MONDAY, time: "09:00", service: "tire-rotation",
    vehicleType: "EV", customerName: "Ana",
  };
  for (let i = 0; i < 4; i++) store.create(base);
  const slot = getSlots(MONDAY, "EV", store.all()).slots.find((s) => s.time === "09:00");
  assert.equal(slot.available, false);
  assert.equal(slot.evChargingRemaining, 2);
  assert.equal(slot.evChargingAvailable, true);
  assert.throws(() => store.create({ ...base, evCharging: true }), {
    name: "BookingError", status: 409,
  });
});

test("charging input must be boolean and charging is EV-only", () => {
  const store = createBookingStore();
  const base = {
    date: MONDAY, time: "09:00", service: "tire-rotation",
    vehicleType: "EV", customerName: "Ana",
  };
  for (const evCharging of ["true", "false", 1, 0, null, {}, []]) {
    assert.throws(() => store.create({ ...base, evCharging }), {
      name: "BookingError", status: 400, message: "evCharging must be a boolean",
    });
  }
  for (const vehicleType of ["Gas", "Hybrid"]) {
    assert.throws(() => store.create({ ...base, vehicleType, evCharging: true }), {
      name: "BookingError", status: 400, message: "EV charging is only available for EV vehicles",
    });
  }
  assert.equal(store.all().length, 0);
  assert.equal(store.create({ ...base, evCharging: false }).evCharging, false);
  assert.equal(Object.hasOwn(store.create(base), "evCharging"), false);
});
