# T5 measurement (read-only, production, 2026-12-02): which connections give up most, last 90 days

66 homes reported auto-fix events in 90 days. "gave up" = episode_gave_up; "homes" = distinct homes with a give-up; "homes with an episode" = distinct homes where that connection broke at all; "recovered" = episodes the box fixed by itself.

| connection | gave up | homes | last | homes with an episode | recovered by itself |
|---|---|---|---|---|---|
| wyoming (voice satellites) | 39 | 10 | 2026-12-01 | 31 | 78 |
| tuya_local | 28 | 8 | 2026-11-29 | 14 | 230 |
| webostv (LG TV) | 22 | 5 | 2026-11-26 | 8 | 369 |
| androidtv_remote | 12 | 4 | 2026-11-09 | 7 | 165 |
| yamaha_ynca | 9 | 1 | 2026-11-20 | 1 | 18 |
| switcher_kis | 6 | 5 | 2026-11-19 | 6 | 6 |
| tuya (cloud) | 5 | 5 | 2026-11-01 | 7 | 59 |
| onkyo | 5 | 1 | 2026-11-21 | 1 | 5 |
| matter | 4 | 3 | 2026-11-28 | 18 | 258 |
| samsungtv | 4 | 2 | 2026-10-05 | 6 | 458 |
| homekit_controller | 4 | 3 | 2026-10-26 | 18 | 72 |
| esphome | 4 | 3 | 2026-12-01 | 5 | 204 |
| electrasmart | 3 | 3 | 2026-10-04 | 3 | 5 |
| mqtt | 3 | 1 | 2026-12-02 | 4 | 24 |
| aux_cloud | 3 | 1 | 2026-11-09 | 1 | 28 |

Reading: wyoming gives up in 10 of the 31 homes where it breaks (a fleet pattern); yamaha_ynca and onkyo are one home each (local); switcher_kis gives up almost every time it breaks (6 of 6 homes, 6 recoveries only).
