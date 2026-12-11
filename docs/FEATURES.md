# Feature checklist: design prototype vs the app in `public/`

Legend: Done = works in the app and is covered by the simulated test or a headless-browser run. Not yet = in the design prototype but not built here.

## Done

| Area | Feature |
|---|---|
| Connect | Bluetooth serial and USB (baud rate found automatically), Bluetooth Low Energy (not yet tried on a real adapter), demo drive, adapter types card, vehicle name and redline |
| Dashboard | At-a-glance row, speed and engine gauges, trip with mileage estimate, vitals, 60-second trace, stored fault codes, vehicle details, sensor details |
| Live data | Table of every reading with status dots and plain-language descriptions |
| Charts | One live chart per reading with min, average and max |
| Value detail | Plain-language description, timeline, stats, linked problems and tips, for this drive or any saved log |
| Logging | Automatic, follows power, autosave every 5 seconds, crash recovery, dropped-link handling, demo logs marked |
| Problems | Saved instantly in a separate ledger, pinned alert bar on every page, count on the tab, review one by one |
| Logs | List, detail with charts and problems, CSV export, delete with confirmation |
| Reflections | Focus list of recurring habits and problems, driver and vehicle split, working on / fixed / not relevant feedback, driving score, mileage and running cost |
| App | Installable, works offline, privacy page, hard-shadow pressable styling, only pressable things look like buttons |
| Vehicle reading | After connecting, each value says Reading… until the car answers. The car's own lists of supported readings are checked, so anything it does not report says Not available, is never polled, never updated and never drawn as a flat line. VIN, maker, model year, fault codes and supported readings fill in only when the car gives them |
| Buttons | Raised with a hard shadow at rest, a light bevel on hover, and a sunken look when pressed |
| Phone layout | The navigation is a row of tabs under the title. It sticks to the top, scrolls sideways and keeps the open tab in view. The alert bar sticks just under it |

## Not yet

| Feature | What it needs |
|---|---|
| Fuel trims, oxygen sensor, timing, fuel rate, intake pressure, catalyst temperature, EGR | More readings in `PIDS` and a check of what each car supports |
| Clear codes, freeze frame, readiness monitors | Extra adapter commands (modes 02, 04 and the monitor status reading) |
| Log replay slider and error markers on charts | UI work on the log detail page |
| Vehicle pop-up in the header and first-run car or bike question | UI work |
| Tyre pressure and A/C readings, and the matching mileage-factor comparisons | Vehicle-specific codes for your car |
| Cloud backup and share links | A backend (for example Supabase) |
| Plain CAN adapters and K-line cables | New adapter drivers |
| iPhone | Not possible in a browser for most adapters. Needs a native app |
