# GitHub Copilot App workshop

**Hands-on companion:** [the workshop guide](https://cherryjain-msft.github.io/copilot-app-workshop/workshop/index.html) has copy-ready prompts and expected results for the exercises that use the three `dealer-*` repositories and the demo assets in this repository.

## Quick start

1. **Fork this repository.** Click **Fork**, choose your GitHub account, then click **Create fork**.
2. **Open your fork in Copilot.** Open the [GitHub Copilot app](https://github.com/github/app), sign in, add your fork as a repository, and start a session.
3. **Set up the Projects exercise.** Fork [dealer-appointments-api](https://github.com/cherryjain-msft/dealer-appointments-api), [dealer-customer-portal](https://github.com/cherryjain-msft/dealer-customer-portal), and [dealer-help-center](https://github.com/cherryjain-msft/dealer-help-center). Create a Project in Copilot and add your three forks.
4. **Try one feature at a time.** Follow the workshop guide in order: **Projects → Automations → Jira Workbench → Parallel sessions → Copilot Fusion**. For each lesson, follow its setup, copy a prompt, replace sample repository names with your forks, and check the expected result before continuing.

## Dealer Service Booking API

Run `npm start` from `app/` (Node.js 20+). Bookings are held in memory.

- `GET /api/services?vehicleType=EV` lists services for `Gas`, `Hybrid`, or `EV`.
- `GET /api/slots?date=2026-12-07&vehicleType=EV` returns `{ date, vehicleType, open, slots }`.
  Each slot has `time`, `available`, and `remaining` for the four service bays per
  date/hour. EV slots also include `evChargingAvailable` and
  `evChargingRemaining` for two independent charging bays per date/hour.
  Charger availability does not imply service-bay availability. Hours are
  08:00 through 16:00; Sundays return `open: false` and an empty slot list.
- `POST /api/bookings` accepts `date`, `time`, `service`, `vehicleType`, and
  `customerName`, plus optional boolean `evCharging` (omitted or `false` means
  no charging reservation). Only EVs may request `evCharging: true`.
  A successful `201` response contains the booking and its `id`, including
  `evCharging` when supplied. A charging reservation uses one service bay and
  one charging bay in the selected hourly slot. Full service or charging bays
  return `409` with a clear `error`; invalid charging input returns `400`.
