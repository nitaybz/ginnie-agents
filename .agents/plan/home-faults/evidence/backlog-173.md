### ab525dd8 dori-dragusich
kind: home (plus an ai fault: the assistant missed the evidence)
still broken now: no (evidence: `switch.dvd` is off since 09:00 local, turned off on schedule by the "דוד - חדר כושר" automation)
cause: the 08:31 turn-off came from Apple Home. It was not the device and not the WhatsApp automation. (evidence: logbook 2026-12-02 06:31:00.050 UTC says "HomeKit send command turn_off for דוד", and power `sensor.dvd_kkh` drops from 2511 W to 0 at the same second. Apple Home also sent the 30.11 08:30:22 turn-off. The 01.12 08:51:23 turn-off and the 02.12 08:45:13 turn-on have no command at all, so they came from the outlet's own button or something paired directly to it.) Firing exactly on the minute suggests an Apple Home automation or Siri, but which one is unverified.
AI fault: the assistant asks the logbook for this device only. That filter drops the Apple Home "send command" lines (I reproduced it with the same query). The trace for 02.12 contains 0 "HomeKit" lines, so it told the customer nobody turned it off. Code: `src/core/brain/backend.ts:1382` and `src/core/ha/automations.ts:349`.
fix: the customer checks Apple Home for an automation or shortcut at 08:31, or a family member who uses Siri or the Home app. Separately, the assistant's logbook read should keep the Apple Home lines (a code change). class: needs-customer (the code change is needs-yes)
customer line (Hebrew): בדקנו: את הדוד ב־08:31 כיבתה פקודה מאפליקציית הבית של אפל (Apple Home), כנראה אוטומציה או סירי, ולא תקלה בדוד; כדאי לבדוק באפליקציית הבית של אפל אם מוגדרת שם אוטומציה בשעה הזו.

### 21941619 dori-dragusich
kind: home
still broken now: intermittent (evidence: on 02.12 the 08:30 check passed because the phone was 88 m from the gym zone centre. On 26.11 it failed.)
cause: the gym zone is small (100 m radius, `zone.ldr_kvshr`) and the phone's position wanders around its edge. (evidence: 26.11 08:06:43 `device_tracker.doriphone` was 93 m away, which counts as in the gym. At 08:06:45 `device_tracker.dori_iphone_ginnie` reported 179 m with 5 m accuracy, which counts as away. The person follows the latest report. No new position came until 09:10, so at 08:30 the person was still "away" and the zone check in automation `1776096800405` failed.)
fix: move the gym zone's centre onto the gym, or widen it a little. Home is about 240 m away, so stay well under that (around 150 m). class: needs-yes
customer line (Hebrew): הבדיקה ב־08:30 רצה, אבל הטלפון דיווח באותו בוקר על מיקום קצת מחוץ לגבול אזור חדר הכושר, ולכן הדוד לא נדלק; נרחיב ונמרכז את אזור חדר הכושר כדי שזה לא יחזור.

### acdca43b dori-dragusich
kind: home (source unproven)
still broken now: unknown (evidence: Ginnie Home's history starts on 22.11, so 19.11 14:01:56 is no longer kept)
cause: unverifiable now. The assistant's logbook read could not have seen Apple Home commands (same filter gap as ab525dd8). In the 10 days still kept, Apple Home switched this boiler often (for example 27.11 16:32 on, 28.11 13:53 on and off). There were also turn-ons with no command at all, which point to the outlet's button. So Apple Home or the outlet button is the likely source. Unverified.
fix: same as ab525dd8 (the customer checks Apple Home, and the assistant's logbook should keep Apple Home lines). class: needs-customer
customer line (Hebrew): את ההדלקה מ־19.11 כבר אי אפשר לשחזר ברישום, אבל ראינו שהדוד מופעל לעתים מאפליקציית הבית של אפל או מהכפתור שעל השקע, וזה המקור הסביר; כדאי לבדוק שם אוטומציות.

### e882f707 dori-dragusich
kind: home
still broken now: yes (evidence: still happens. On 23.11 it went on at 19:30:00, showed off at 19:30:05 and on again at 19:30:14, while power read 2586 W at 19:30:15. On 25.11 it went on at 18:00:00, showed off at 18:00:05 and back on, while power read 2564 W at 18:00:06.)
cause: the Legrand Zigbee outlet (`switch.dvd`) sometimes reports "off" for about 5 seconds right after it turns on, while the heater keeps drawing power. It is a false reading, not a real cut. The 06.10 case itself is no longer kept, so the "no power until 18:45" part cannot be checked. Side effect: a false "off" WhatsApp message from automation `hvdat_vvatsap_bkl_hdlkh_vkybvy_shl_hdvd`.
fix: have the WhatsApp automation ignore flips shorter than about 10 seconds, and check the outlet's firmware (`update.dvd_qvshkhh` state is unknown). class: needs-yes
customer line (Hebrew): בדקנו: הדוד עצמו ממשיך לחמם, אבל השקע החכם מדווח לפעמים "כבוי" לכמה שניות מיד אחרי ההדלקה; נתקן כך שדיווח רגעי כזה לא ישלח הודעה מבלבלת.

### 7913ffb2 dori-dragusich
kind: home
still broken now: washer no, dryer yes (evidence: washer flashes came 3 min after each cycle ended, 18 cycles between 22.11 and 30.11. The dryer plug `switch.myybsh` (Switcher) was unavailable from at least 22.11 until today 07:28 local, and is now back but switched off. The dryer finish automation did not run once in 10 days.)
cause: the washer rule was already rewritten (ends after 3 min under 10 W). The dryer cannot alert while its plug is offline. Also, the rewritten dryer rule waits 25 min under 600 W (to cover the cool-down), which is longer than the 15 min the customer asked to remove. (evidence: `automations.yaml` ids `syvm_kbysh_hbhvb_avr_tlvyzyh` and `syvm_yybvsh_hbhvb_avr_tlvyzyh`)
fix: the customer confirms the dryer plug is on and connected. Changing the dryer's 25-minute wait is a decision for Nitay. class: needs-customer (wait length: needs-yes)
customer line (Hebrew): ההבהוב של סיום הכביסה עובד עכשיו כ־3 דקות אחרי הסיום; השקע של המייבש היה מנותק כמעט שבועיים ועכשיו הוא כבוי, אז כדאי לוודא שהוא דלוק כדי שגם ההבהוב של המייבש יעבוד.

### e690b476 moshe-rozen
kind: question (feedback)
still broken now: no (evidence: nothing changed on Ginnie's side)
cause: neither of the home's two Ginnie voices changed recently. (1) The Ginnie app's spoken answers use ElevenLabs, the same voice since 2026-10-05. The last one played 30.11 23:24, 85 characters. (2) The HomePod in the living room (`media_player.slvn_2_slvn_2`) reads the family-calendar reminders aloud every day (script `homepod_calendar_reminder`, `tts.ginnie_tts`). That voice is OpenAI's male "echo", unchanged since 09.2026, last spoken today 07:30. The new OpenAI backup voice ("nova") is not released, and the box runs 3.1.62. The HomePod reminders that speak unprompted ("אריאל, אני מקווה שכבר יצאת מהבית…") are the likely trigger. Unverified.
fix: ask which device spoke. If it was the HomePod, offer a different reminder voice. class: needs-yes
customer line (Hebrew): תודה על המשוב; לא שינינו לאחרונה את הקול, אבל ייתכן ששמעתם את תזכורות היומן שה־HomePod בסלון מקריא, ואם תספרו לנו מאיזה מכשיר הקול נשמע נוכל להחליף אותו לקול נעים יותר.

### 13ca0475 moshe-rozen
kind: home
still broken now: no (evidence: `climate.mzgn_myny_mrkzy` is available now, state off, 21°C. It worked 01.12: cool at 11:13, off at 13:33, and Apple Home commands at 18:19.)
cause: an update of the Tuya Local connection removed the home's own Tadiran air conditioner definition file (`tadiran_ac.yaml`, which is not part of the update). The connection was reinstalled 01.12 00:32 local and the file was restored (it carries its old 22.02 date). Who restored it is unverified. Remaining risk: the next Tuya Local update can remove it again.
fix: done. Making the file survive future updates needs a yes. class: done-or-not-a-fault
customer line (Hebrew): הבעיה תוקנה: קובץ ההגדרה של המזגן נמחק בעדכון והוחזר, והמזגן חזר לשליטה מאז הלילה של 01.12.

### 7a5a92da moshe-rozen
kind: question (and a feature request)
still broken now: no (evidence: not a fault)
cause: (1) WhatsApp with Ginnie needs the Ginnie+ Standard or Max plan. This home has a free Ginnie+ Standard plan until 2027-02-19 (granted 19.11, reason "טסטים"), so WhatsApp keeps working until then. (2) Ginnie's WhatsApp alert sends only to the numbers paired with the home, all of them or one. There is no way to send to a WhatsApp group (alert step in `src/core/brain/core-skills.ts`).
fix: Nitay or Gilad a
[... cut here; the full reply is in the helper's chat]