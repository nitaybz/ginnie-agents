### ddeef070 uriahg
kind: ai (the customer also needs to give a code, see fix)
still broken now: yes. No Aqara or G410 device exists in Ginnie Home. The hallway automation `automation.vr_msdrvn_btnv_h_bdlt_rb` still starts from `binary_sensor.front_door_motion_2`, which is unavailable. It last ran 2026-11-24 18:15.
cause: The doorbell showed up as an Apple Home accessory ("Doorbell Repeater-E614") that is waiting to be paired. Pairing needs its setup code, and the code can only be entered through a secure form in the Ginnie app. The customer only uses WhatsApp, and the assistant twice told him to "continue in the Ginnie app" before it asked whether he has it. (evidence: trace `wa-972509080709_2026-11-25.jsonl`, the pairing tool found "no HomeKit accessory is advertising right now" and the replies send him to the app; no Aqara entry in the box's connection list)
fix: The customer has to get the doorbell's setup code and either install the Ginnie app or let us enter the code with him. After pairing, the automation must move to the new sensor, which needs his yes. class: needs-customer
customer line (Hebrew): הפעמון החדש עדיין לא מחובר ל־Ginnie Home כי החיבור שלו דורש קוד הגדרה, נחזור אליך כדי לחבר אותו יחד איתך ואז נעביר את הדלקת האור במסדרון לפעמון החדש.

### f6fa01bf uriahg
kind: home
still broken now: no. Apple Home controlled `switch.spot_old` without trouble on 11-22 at 16:41, on 11-23 and on 11-24 and 11-25 (on at 15:00, off at 19:00). The only error lines since then are short 30-second update gaps (12-02 02:05), and the state is `off` now.
cause: On 11-21 the switch refused local connections from Ginnie Home (`ConnectionRefusedError(111, Connect call failed ('192.168.1.7', 9957))`, trace `wa-972509080709_2026-11-21.jsonl`). It cleared by itself by the next day. Likely a temporary hiccup in the switch itself (unverified).
fix: Nothing to do. Ask the customer whether his Apple Home automation is still working. class: done-or-not-a-fault
customer line (Hebrew): התקלה בחיבור למתג Spot Old חלפה, ומאז 22.11 הום קיט מדליק ומכבה אותו כרגיל, נשמח לדעת אם אצלך הכול עובד.

### a980d1c8 nyitshaki-vyt
kind: feature (plus an AI fault)
still broken now: partly. Many switch channels are now set to show as lights (about 60 such entries, for example "לד סלון" and "תאורה ראשית"). Some channels still show as sockets (`switch.6_gang_switch` … `_12`, marked `outlet`).
cause: The iPhone app has supported a shared home-screen layout since 2026-10-28, including showing channels on separate cards and hiding cards (ginnie-app main fe9517b34, `HomeSharedLayout.swift`: "separated", "hidden"). The assistant's own instructions still say the iPhone keeps its own layout (`src/core/brain/app-layout.ts:25`), so it told the customer this only works on Android. Unverified: whether his iPhone app version already has the shared layout.
fix: Correct that instruction in the assistant. The remaining channels can be set to show as lights, and duplicate cards hidden, with his approval. class: needs-yes
customer line (Hebrew): אפשר להציג כל ערוץ תאורה בכרטיס משלו ולהסתיר את המפסקים הכפולים גם באייפון, נחזור אליך כדי לסיים את זה יחד.

### 873faf57 simoneginelli-home
kind: home (outside service) plus an AI fault
still broken now: no. The box's logs (kept since 11-26) show 5 successful spoken answers ("Speech done", for example 11-29 11:24, 68 characters, 4.9 s of sound) and no failed ones. ginnie-ai is 3.1.62.
cause: Our voice provider (ElevenLabs) ran out of credits across all homes on 11-22 and 11-23, and speech has worked again since 11-25. The assistant also wrongly assumed he has an iPhone.
fix: Already fixed. class: done-or-not-a-fault
customer line (Italian): La voce di Ginnie si era fermata per un problema temporaneo del nostro servizio vocale, ora è stato risolto e dovresti di nuovo sentire le risposte.

### 48a43fd8 simoneginelli-home
kind: home (outside service), a duplicate of 873faf57
still broken now: no (same evidence as 873faf57).
cause: Same as 873faf57. ElevenLabs credits ran out on 11-22.
fix: Close it together with 873faf57. class: done-or-not-a-fault
customer line (Italian): Come per l'altra segnalazione, la voce è tornata a funzionare dal 25 novembre.

### 4a70e74f simoneginelli-home
kind: home
still broken now: the map works. The map tiles now load through Ginnie Home: `/api/map_tiles/raster/2/2/1.png` returns 200 (an image) and the vector tiles return 200 (431 KB), using OpenStreetMap, which needs no key. Ginnie Home is 2026.10.4. **However**, his Xiaomi phone is no longer connected: the only phone-app entry is "Ginnie PC", and there is no Xiaomi location tracker.
cause: The October version showed "API key required" on the map. The current map source needs no key (the exact cause in October is unverified). Separately, the phone was removed or signed out, so whether he is home is not tracked at all.
fix: Map: already fixed. Phone: the customer signs the Companion app on the Xiaomi back in to this home. class: needs-customer
customer line (Italian): La mappa ora funziona, ma il tuo Xiaomi non risulta più collegato a casa: riapri l'app Companion e accedi di nuovo, così Ginnie saprà quando sei in casa.

### 38a81a86 gilad-dimerman
kind: home
still broken now: no. The PlayStation connection for HalavNatul is `loaded`, and its readings are current (`sensor.office_halavnatul_last_online` 2026-11-30 22:41, `media_player.playstation_5` off). There was a single short fetch error on 11-27 01:58.
cause: On 11-18 the connection was stuck in a setup error. It works since Ginnie Home was updated to 2026.11.2 and restarted on 11-30 21:45. It is unverified whether the update itself is what fixed it.
fix: Already fixed. class: done-or-not-a-fault
customer line (Hebrew): החיבור ל־PlayStation Network של HalavNatul עובד עכשיו, והנתונים מהחשבון מתעדכנים שוב ב־Ginnie Home.

### 6a03da8b erez-baron
kind: feature, now fixed
still broken now: no. `climate.salon_ac` ("salon AC") is in Ginnie Home through Matter, added 2026-11-03 08:11, and its state is off. It sometimes drops to unavailable for a few minutes (11-30 18:02, 12-01 19:33).
cause: When reported on 10-21 the living-room AC was only in Apple Home. It was added to Ginnie Home on 11-03. It has no room set, so the assistant can only find it by name.
fix: Already done. Placing it in the living room would help, and needs a yes. class: done-or-not-a-fault
customer line (Hebrew): המזגן בסלון מחובר עכשיו גם ל־Ginnie Home, אז אפשר לבקש ממני להדליק ולכבות אותו.

### c04fdd17 shlomi20071988-vyt (found from the session id in the AI analytics table)
kind: feature
still broken now: yes. There is no Paradox alarm, connection or add-on on the box. Its alarm-type add-ons are pima, visonic_cloud and locknalert_mqtt.
cause: Ginnie Home has no ready-made Paradox connection. Nitay marked this on 10-14 as development work.
fix: New development, a product decision. class: needs-yes
customer line (Hebrew): אין עדיין חיבור מוכן לאזעקת Paradox, הבקשה שלך אצלנו בפיתוח ונעדכן כשזה יהיה זמין.