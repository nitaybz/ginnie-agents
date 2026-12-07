# Every fault report has an owner (milestone home-faults)

## Original request (owner, 2026-11-30 to 2026-12-02, verbatim, Hebrew)

- "יש לי פנטזיה שתקלות שהם לא AI אלא תקלות טכניות בבית יעברו איזה תהליך אחר, יסומנו בצורה שונה, אולי אפילו יעברו לאיזה תהליך של תיקון תקלות אוטומטי"
- "אני רוצה לדעת בדיוק איך התיקון יתבצע, מי יתקן אותו, מי ידווח שטופל ולאן"
- "אנחנו חייבים על זה מעקב מוחלט, אני רוצה לדעת הכל, לא מראש אלא בדיעבד, כמה תקלות דווחו, כמה תוקנו לבד, כמה לא הסתדרו ומצריכות התערבות שלי או של הלקוח. אולי בכלל עומר הסוכן שלנו צריך להיות מעורב בזה"
- "אם יש עניינים של שינויי אררכיטקטורה של הAI אני רוצה לוודא בעצמי, ואם רואים בעיה שחוזרת עוד פעם ועוד פעם ... אני רוצה להיות חלק. אני לא רוצה שהבעיות שנפתחות יפתרו על ידי פאץ׳ על פאץ׳ על פאץ׳ אלא עם מחשבה, הצמדות לחוקים ותמיד כוונון לפתרון בעיות עתידיות בפתרון הנוכחי"

Answers on the decision page `home-faults-plan` (2026-12-02):
1. Omer receives every report and runs it to the end: yes.
2. Each report marked with a kind and an outcome: yes, "אולי להוסיף גם בקשה לפיצ׳ר".
3. Safe actions list as written: yes.
4. Box auto-fix give-ups enter the queue: yes, plus: "יש פה סקופ שהוא גדול יותר ... 1. האם האינטגרציה הספציפית הזאת יוצרת בעיה קבועה במערכת ואולי אפשר לטפל בה, לתקן אותה או פשוט לסמן משהו שהוא לא מספיק טוב וכדאי להמנע בשימוש שלו (אולי אינטגרציה אחרת?) 2. אם זה אירוע מקומי למשל הרכיב החליף IP או שלמשל משהו השתנה בפורמט, אולי צריך להוריד גרסה אחת אחורה של האינטרציה, אולי קובץ הושחט וצריך טיפול. כל אלו עומר יוכל לתפעל ולהאציל את הסטודיו ... חשוב מאד שיהיה לנו בקרה שותפת על זה, כל התקלות שנמצאו, שטופלו, איך הן טופלו, אם זה מקושר לסטודיו אז שיהיה לינק לשיחה ששם זה טופל (לשים לב לשים פורט בלינק)"
5. Who tells the customer: "ג'יני שולחת לבד" + "Ginnie AI יחזיר תשובה שהבעיה טופלה, הוא צריך להגיד משהו בסגנון של ״איתרנו אצלך בעיה ורציתי לספר שהיא תוקנה״ ... מתחת אני מצפה פירוט קצר ופשוט להבנה, לא טכני מדי של מה הייתה הבעיה ואיך טיפלנו בה."
6. Numbers: Sunday review, "אפשר גם אצל עומר וגם בתוך טבלת הAutoFix שלנו בקלאוד".
7. The 24 open reports: "לא, תטפל בהם אתה עכשיו" (handled by the controller session outside this milestone).

Amendment (owner, 2026-12-06, in chat ginnie-ai#111, verbatim): "אני לא רוצה שזה יהיה תלוי בגילעד לדבר עם לקוחות, אני חושב שכשיש תקלה שמדווחת לתמיכה, עומר פותר והתשובה או שאלה חוזרת דרך הוואטסאפ של ג׳יני AI, הוא אמור להגיד שזה תשובה מהתמיכה, ואם יש צורך שהלקוח יענה או יבצע משהו הוא יכתוב לו, אם הלקוח מגיב לזה באיזושהי צורה (לא בהכרח reply ישיר) אז אם צריך הוא מעביר את זה חזרה לתמיכה ולעומר. ככה בינהם עד שהבעיה נפתרת. אגב, אם עבר חלון הזמן של 24 שעות צריך איזה טמפלייט שאומר משהו בסגנון של ״קיבלת תשובה מהתמיכה:״" This answers design question 9 and changes R2 and R6 (new R9, A9).

Answers on the decision page `home-faults-design` (owner, 2026-12-07, 11:04 to 11:11 UTC; comments verbatim):
- 1 A connection counts as failing across the fleet from 3 homes in a month. 2 Omer opens the study chat in Studio by himself and tells Nitay. 3 The "not good enough" mark shows only on the AutoFix page and in Sunday's summary: "אנחנו נצטרך להבין איפה זה קורה ומה אי אפשר לתקן ונציע חלופה או פתרון בהתאם למה שגילינו, קצת קשה להחליט מראש". 4 Start with all four (voice speakers, Tuya local, LG TVs, Switcher).
- 5 WhatsApp, else the app. 6 Tell what the customer reported and what stopped a device of theirs, NOT final: "בגדול תקלות על מכשירים צריך להודיע ללקוח, אבל צריך לשים לב שלא מציפים אותם... אני צריך קודם להבין מה ההיקף של כמות ההודעות שתשלח ולפי זה אחליט, אולי הודעה ראשונה שולחים ללקוח והודעה שניה שבאה אחרי פחות מX זמן עוברת אישור שלי". 7 Immediately, except 22:00 to 08:00 (his later click overrides 09:00 to 20:00). 8 The wording rules and tone: yes.
- 10 Add the auto-fix budget fix to the plan: yes.
- 11 A decision question while a case is open: "ג׳יני צריך להיות מודע להודעות שנשלחו מהוואטסאפ שלו ואם הלקוח מגיב קודם כל הוא בודק אם זה תגובה להודעה על פתרון תקלה או בקשה חדשה (מבחינתי לשים שם decision API שקורא את ההודעה הראשונה של הלקוח אחרי שכתבנו לו מהתמיכה ומחליט אם זה תגובה או בקשה חדשה, צריך לבדוק את זה, זו רק הצעה)". 12 Ginnie answers what she can and passes it to Omer. 13 Only related messages and Ginnie's answer go back to Omer. 14 When nobody reported it: the home's admins linked to WhatsApp. 15 7 days, then: "יותר נכון 7 ימים וזה צריך לעבור אלי להחלטה, לא נסגר לבד, שעומר ידבר איתי". 16 The message and template wording: yes, register it.

Answers of 2026-12-07 (owner, in chat ginnie-ai#111, verbatim): "1. כן 2. תוך 24 שעות- ובכלל זה משהו שצריך לעקוב אחריו, אם זה מגיע למצב גם של פעם ביום זה עדיין מוזר, במקרה כזה הייתי מוריד את התקלה. עכשיו אני לא רוצה הודעות כשהתיקון אוטומטי של הקוד מתקן, רק כשמשימה בסטודיו סידרה. 3. כן אגב אני מצפה שהעמוד auto-fix הקלאוד שלנו יכיל את כל המידע והשינויים שיש, הוא צריך להיות המקום שבו אני בודק לעומק את העבודה של עומר, כמו התקלות, כמה הועבר לסטודיו, כמה נפתר, כמה לא נפתר, כל הסטטיסטיקות האפשרויות, אני צריך תמונה מלאה מלאה מלאה ככל האפשר". Meaning: (1) yes to a fourth fix round on T3; (2) design item 17 answered: a second customer message to the same home within 24 hours needs his approval, the message rate per home is tracked and a home reaching about one a day is flagged to him so the underlying fault is treated, and no customer message when the box's own auto-fix fixed it, only when a Studio task did; (3) yes to applying the cloud database change and merging the cloud page; (4) new R11.

## Outcome

Every fault, whether a customer reported it, the nightly Dreamer found it, or a box's auto-fix gave up on it, gets one record that says what kind it is, who is handling it, how it was handled, a working link to the Studio chat that handled it, and how it ended. Omer owns the queue end to end. Nitay sees the counts every Sunday and on the cloud AutoFix page. A customer whose fault was fixed hears it from Ginnie in their own language.

## Requirements

- R1. One fault record per case, in the cloud database, for all three sources (customer report, Dreamer, box auto-fix give-up). Each record carries: kind (AI, home, app, feature request, question or feedback), outcome (fixed by itself, fixed in Studio, fixed by Gilad, waiting for Nitay, waiting for the customer, not a fault), a short plain "how it was handled", the handler, and the Studio chat link when Studio handled it. Older reports get kind and outcome once from what is already known.
- R2. Omer reads new fault records during his working-hours scans, sorts each into a kind, and routes it: AI fault to a Studio chat in ginnie-ai; home fault to a Studio repair chat; app fault to a Studio chat in ginnie-app; anything needing hands at the home to a Fleet Operations task for Gilad; anything needing the customer (an answer, or an action such as replugging a hub) to the customer through Ginnie AI's WhatsApp as a reply from support (R9), never through Gilad; a decision only Nitay can make to Nitay through Adam; feature requests and questions are recorded and counted. Omer verifies a fix against live data before he closes the record, and records the outcome.
- R3. A Studio repair chat in a home may do, without asking: reconnect a dropped connection (reload an integration), restart Ginnie Home or a stopped app, update an app to the version already released to everyone, and read anything. It needs Nitay's or Gilad's yes first for: deleting, changing or moving a device, automation or setting; installing anything new; signing in to the customer's account at an outside service; anything the customer would feel at home (a device turning on or off); any action during quiet hours. After each action it checks the fault is gone; if not, it stops and hands over instead of retrying.
- R4. AI faults follow the owner's rule (memory `feedback_architecture_and_recurring_with_owner`): a fix that changes how the AI works, or a fault of a kind that came back before, goes to Nitay before anything is built; every fix names the real cause and the general rule and has a test guarding the whole kind. Omer groups similar faults and, on a repeat, brings Nitay the history instead of opening another fix.
- R5. Box auto-fix give-ups enter the queue, with repeats on the same home and integration merged into one record. Two angles:
  - R5a. Local: a Studio repair chat looks for the local cause (address changed, a new version broke it, a damaged file) and fixes within R3, asking first for anything outside it (for example going back one version).
  - R5b. Fleet: an integration that keeps failing across homes is studied (fix it, or mark it as not good enough and suggest an alternative). The design of R5b goes to Nitay on a decision page before it is built (he asked to be part of it).
- R10. The box's auto-fix gives a new large outage of a connection its own fresh set of tries even while an older partial episode of the same connection is open, and a partial episode open for a long time goes to Omer's queue instead of silently holding the tries (owner yes on design item 10, 2026-12-07; measured case: gideon-kaempfer ZHA, 2026-12-02).
- R11. The cloud AutoFix page is THE place where Nitay inspects Omer's work in depth, as full a picture as possible (owner, 2026-12-07): every fault with its full history; how many went to Studio, with links; how many were solved and not, and by whom; per kind, outcome, home and integration; over time; the fleet view of failing connections; the box auto-fix episodes and outcomes; customer messages sent and their replies; repeats sent to Nitay; the waiting-for-Nitay and waiting-for-customer queues. Shown to him in a real browser before it is called done.
- R6. When a record closes as fixed and a customer is involved, Ginnie AI sends that customer one message in their language: we found a problem at your home and wanted to tell you it is fixed, then a short, simple, non-technical line of what the problem was and what was done. The wording rules and the way the message reaches the customer go to Nitay before it reaches any customer. A record already carrying `orchestration_info.customer_notice` (a customer told by hand) is never told again; every message sent writes that marker. Amended 2026-12-07: only a fault fixed by a Studio task is told (fault_outcome fixed_in_studio); nothing is sent when the box's own auto-fix (reload, restart, self-heal) fixed it. A second message to the same home within 24 hours waits for Nitay's approval. The rate per home is tracked; a home reaching about one message a day is flagged to Nitay so the underlying fault is treated instead.
- R9. Support talks with the customer through Ginnie AI (amendment 2026-12-06). When Omer resolves a support-reported fault, or needs something from the customer, the message reaches the customer through Ginnie AI's own WhatsApp, clearly marked as a reply from support, in the customer's language. The customer's response in any form (not only a direct reply) is recognized by Ginnie AI as belonging to that open support case and, when needed, passed back to support and Omer; they go back and forth this way until the fault is resolved, so the open case is part of what Ginnie knows in that conversation. Outside WhatsApp's 24-hour window a new Meta template is used, along the lines of "You got a reply from support:" followed by the text, in Hebrew and English like ginnie_home_alert; its exact wording and its registration at Meta need Nitay's yes. This changes how Ginnie AI works, so the concrete design (how a case is attached to the conversation, how Ginnie decides a message relates to it, what goes back to Omer, what the customer sees) goes to Nitay on the design page before anything is built. RULE 0 holds.
- R7. Counts, after the fact: Omer's Sunday review carries how many faults were reported, fixed by themselves, fixed in Studio, fixed by Gilad, waiting for Nitay, waiting for the customer, by kind. The cloud AutoFix page shows the same counts and the list of records with how each was handled and its Studio link.
- R8. Every Studio link Omer sends or stores opens: it carries the Studio port (today's links lack `:8443` and do not open).

## Global constraints

- Customer boxes are read-only except the R3 actions and actions Nitay or Gilad approved for that case.
- No customer names, phones or emails in Studio chat titles, code, tests or fixtures; the device name is enough.
- Plain Hebrew to Nitay, no codes; Nitay's global writing rules (no em dashes).
- RULE 0 and every ginnie-ai rule apply to the R6 message (any language, no per-language word lists in guarded prompts; fallback copy in `fallback-copy.ts`).
- Production steps each need Nitay's yes: applying the cloud database change, merging to ginnie-cloud main (it deploys), a ginnie-ai release, switching Omer's new routine on.
- Omer stays silent by default (his channel hygiene rules); new work adds no new routine message beyond what R2, R6 and R7 need.

## Non-goals

- No change to the box's own auto-fix steps (wait, reload, restart, give up), except R10.
- No new customer-facing screen beyond the AutoFix page addition.
- The 24 open reports of 2026-12-02 are handled by the controller session directly, not by this milestone.

## Acceptance

- A1. The cloud database holds kind, outcome, how-handled, handler and Studio link per record; a give-up creates or updates one record per home and integration; verification SQL after applying shows the columns, the rights, and one negative test.
- A2. Omer's tests: a new customer report, a Dreamer report and a give-up are each sorted and routed to the right place; a repeat of an AI fault kind goes to Nitay instead of a new Studio chat; nothing is closed without a live check.
- A3. Every Studio link written by Omer's tool carries the port; a test fails on a link without it.
- A4. The repair chat's standing instructions list exactly the R3 actions and stops; a dry run on one real closed case shows it stays inside them.
- A5. R5b design and R6 wording and delivery each on a decision page, answered by Nitay before build.
- A6. The R6 message: tests in ginnie-ai for language, plainness and one message per case; live check on the owner's home.
- A10. ginnie-pc tests: a full outage after an old partial episode spent its reloads gets reloaded; a long-open partial episode is reported to the queue; nothing else in the auto-fix steps changes; release needs Nitay's yes.
- A6b. Before R6 sending is built: the expected number of customer messages per home per day and per week, measured on real fault data, brought to Nitay, and his rule for a second message within a short time recorded (design item 6).
- A9b. Before R9 matching is built: the "reply to support or a new request" decision question measured on real conversations (design item 11), results brought to Nitay.
- A11. The AutoFix page carries every item of R11, each checked against the database on real data, and Nitay saw it in a real browser.
- A9. R9 design answered by Nitay on the design page before build; tests in ginnie-ai that a support message is marked as from support and reaches the customer in their language, that a response in another form is matched to the open case and passed back to Omer, that an unrelated message is handled as usual, and that outside the 24-hour window the approved template is used; tests in Omer's tool that a customer-needed step goes through this channel, not to Gilad; live check on the owner's home.
- A7. The Sunday review and the AutoFix page show the R7 counts; checked against the database on one week of data.
- A8. Independent review passes for each part; full suites and builds green in each repo touched.

## Authorized external systems

Read-only: Supabase, customer boxes (read-only SSH), Studio. Writes only with Nitay's yes per the production-steps constraint.

## Finish boundary

All parts merged and live after Nitay's yes on each production step; R5b and R6 built only after their design pages are answered.

## Unresolved decisions

None for R1 to R4, R5a, R7, R8. R5b, R6 and R9 have their design approval built in as tasks (A5, A9).
