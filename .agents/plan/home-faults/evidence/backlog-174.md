### 65f52421 gideon-kaempfer
kind: home (the customer asked for a Ginnie Home update)
still broken now: no. Evidence: the box runs Ginnie Home 2026.11.3 (`/api/config`). The bed connection is loaded ("Master bedroom bed"), and the bed buttons were used on 11-30 and 12-01 07:11 UTC. Ginnie Home was last started 2026-12-01 19:28 UTC from an image downloaded on 11-30.
cause: the bed connection's new version needs Ginnie Home 2026.11.0 or newer. The box was on 2026.10.4 when he asked, and it has been updated since. Who updated it is unverified.
fleet: 55 homes still run 2026.10.4. Only 16 run a 2026.11 version (5 on .3, 4 on .2, 3 on .1, 2 on .0, plus 2 offline). Ginnie Home has no fleet-wide release target (`fleet_app_targets` has rows for panel, ai, edr and vision only), so **2026.11 is not released to everyone**. The newest version available is 2026.11.3.
fix: nothing to do. class: done-or-not-a-fault
customer line (English): Your Ginnie Home is now on the November version, so the adjustable bed connection loads and works again.

### 2d8abe84 gideon-kaempfer
kind: home
still broken now: yes. Evidence: 10 of his 71 Legrand/BTicino Zigbee devices are fully unavailable, all since the restart at 2026-12-01 19:28:30 UTC. They are the living room atmosphere, corridor, staircase wall, Assaf balcony, Nadav room cylinder, Nadav bathroom, basement office wall and closet lights, the office shutter and the boiler outlet.
cause: the Zigbee network cannot reach those switches. The log shows "Failed to send request: NWK_NO_ROUTE" 10 times and "MEM_ERROR" 2 times (for example `automation.master_bedroom_down_light_on`, 2026-12-02 03:31). The auto-fix gave up on Zigbee at 2026-12-02 01:37 UTC after 4 reloads; at its worst 206 of 397 entities were affected. The Zigbee connection and the SMLIGHT SLZB-07p10 coordinator both show as loaded. Exactly why the routes fail is unconfirmed.
fix: switch the affected switches off and on at the breaker, which keeps their pairing. Then, with a yes, check the coordinator's health and firmware and restart it. Reloading and restarting Ginnie Home have already failed. class: needs-customer, and needs-yes for the coordinator
customer line (English): Ten of your BTicino switches lost their route to the Zigbee hub; switching them off and on at the breaker usually brings them back without re-pairing, and we are checking the hub itself.

### db166d28 gideon-kaempfer
kind: home
still broken now: no. Evidence: the charger shows Available with no error. Its last heartbeat was 2026-12-02 10:28 UTC and its config response came 2026-12-01 19:28 UTC. Reconnects are 0, `switch.charger_availability` is on, and the last session used 39.6 kWh.
cause: the charger connection (OCPP) got stuck while the network link stayed up. It recovered at the Ginnie Home restart and update on 2026-12-01 19:28 UTC. The original cause can't be proven because the October logs are gone.
fix: none. A downgrade is not needed. class: done-or-not-a-fault
customer line (English): Your charger is talking to Ginnie Home normally again since yesterday's update, so no downgrade is needed.

### 7eeeaa6f tuti-naor
kind: home
still broken now: yes. Evidence: `cover.curtain_3_74` (the living room curtain) has been unavailable since at least 2026-11-23, which is as far back as history goes. Three other devices on the same SwitchBot Hub Mini are also unavailable: `cover.roller_shade_2f`, `cover.roller_shade_71` and `cover.vylvn_hkhshkh_gdvl`.
cause: that second SwitchBot Hub Mini is offline. The Matter log for its node @1:5 shows "Resolving (no address known)" and "Peer did not acknowledge… timed out after 2m 21s" (2026-12-01 13:24/13:26). The other hub (node @1:4) is online.
fix: the customer unplugs and replugs that Hub Mini and checks that it is on the home Wi-Fi. class: needs-customer
customer line (Hebrew): הבעיה היא שהרכזת של SwitchBot שמחוברת לווילון בסלון (ולעוד שלושה וילונות) מנותקת מהרשת, נבקש ממך לנתק אותה מהחשמל ולחבר שוב, וזה אמור להחזיר אותם.

### a4ec61f9 tuti-naor
kind: home
still broken now: yes. Evidence: `lock.lock_ultra_4b` ("דלת כניסה", the front door) has been unavailable continuously since at least 2026-11-23. Its hub, Matter node @1:4 (a Hub Mini), is online with a working subscription ("Subscription successful @1:4", 2026-12-01 13:24). The curtain on the same hub, `cover.vylvn_khgy`, works.
cause: the hub is fine, but the lock itself does not reach it. This is most likely Bluetooth range, a flat battery, or the lock no longer being linked to the hub in SwitchBot. Unverified which of the three.
fix: the customer checks the lock battery and that the lock is linked to the hub in the SwitchBot app, and moves the hub closer to the door if needed. class: needs-customer
customer line (Hebrew): המנעול לא מצליח להתחבר לרכזת של SwitchBot (הרכזת עצמה תקינה), לכן כדאי לבדוק את הסוללה של המנעול ושהוא מקושר לרכזת באפליקציית SwitchBot, ואז השליטה מרחוק תחזור.

### 9d6a17f5 tuti-naor
kind: question
still broken now: unknown. No speed measurement exists in the home.
cause: there is no router connection to read. The only router item is a "X50Pro" entry that someone marked ignored (`upnp`, source=ignore, not_loaded). The AI's "the router connection isn't loaded" was technically true but misleading; it was never set up.
fix: none for the fault. Adding router monitoring would be a new feature and needs a yes. class: done-or-not-a-fault
customer line (Hebrew): Ginnie Home לא מחובר לנתב שלכם ולכן לא יכול למדוד את מהירות האינטרנט, אם האיטיות חוזרת כדאי להפעיל מחדש את הנתב ולהריץ בדיקת מהירות בטלפון.

### f14069ea daniel-goldberg
kind: home (on the Apple Home side)
still broken now: no. Evidence: Apple Home commands for the Living Room AC do arrive, for example "send command set_hvac_mode… for Living Room AC" at 2026-11-29 12:01 and 12:13 UTC.
cause: on 2026-11-27 between 15:00 and 19:00 UTC no Apple Home command reached Ginnie Home at all; the logbook has zero HomeKit entries. `climate.living_room` was available the whole time. The first change was Ginnie's own "cool" at 18:00:49. So the command was lost between the phone or Apple home hub and the box. Why it was lost is unverified.
fix: none. If it happens again, check the Apple home hub (Apple TV or HomePod). class: done-or-not-a-fault
customer line (Hebrew): הפקודה מאפליקציית Home באותו ערב לא הגיעה בכלל ל־Ginnie Home, כנראה תקלה רגעית בצד של אפל, ומאז הפעלה של המזגן דרך Home עובדת כרגיל.

### db3f8e2c heli-simioni
kind: home, plus an AI fault in the wording (it said "it's off" firmly while the user said it wasn't)
still broken now: yes, in a new way. Evidence: the old entity `switch.vr_knysh` no longer exists. The entrance light is now `light.switch_17_lightbulb` ("אור כניסה"). It followed on and off normally from 11-23 to 12-02 (276 off, 274 on), but it has been unavailable since 2026-12-02 06:32 UTC.
cause: since this morning the Legrand Gateway is unreachable. Its connection (homekit_controller) is stuck retrying with "Error while connecting to device ['192.168.7.25']:5001: Connection closed (AccessoryDisconnectedError)". The hourly auto-fix reloads (07:33, 08:33, 09:33 and 10:33 UTC) report "ok" but don't help. The October mismatch was on the old, since-removed entity; its cause can't be proven because those logs are gone.
fix: the customer unplugs and replugs the Legrand Gateway. A Ginnie Home restart is safe to propose but unlikely to help. class: needs-customer
customer line (Hebrew): הרכזת של Legrand שמפעילה את אור הכניסה ושאר המתגים התנתקה הבוקר מהרשת, נבקש לנתק אותה מהחשמל ולחבר שוב כדי שנוכל לשלוט באור שוב.

On the tuti-naor box I briefly saved one history download to a temporary file and deleted it right away. That was the only write. No device, setting or connection was touched.