# Запозичення й залежності

| Що | Ліцензія | Як використано |
|---|---|---|
| React, React DOM | MIT | у збірці |
| Sofia Sans, Sofia Sans Condensed (Fontsource) | OFL-1.1 | шрифти, вбудовані в збірку |
| blackbox-log-viewer | GPL-3.0 | передбачення й декодування кадрів Blackbox звірено з його кодом |
| Betaflight 2025.12.5 | GPL-3.0 | назви полів, типові значення, формули фільтрів |
| ArduPilot Copter-4.6.3 | GPL-3.0 | формати повідомлень, біти `LOG_BITMASK`, формули фільтрів |
| ArduPilot Wiki | CC-BY-SA-3.0 | пороги з посиланнями; тексти написано заново |
| ArduPilot WebTools | GPL-3.0 | як розрізняти batch-дані до й після фільтрів |
| PID-Analyzer, PIDtoolbox | THE BEER-WARE LICENSE, GPL-3.0 | ідея відгуку через деконволюцію; код власний |

Через GPL-3.0 у джерелах увесь проєкт — GPL-3.0.

Лише для розробки: Vite, Vitest, Playwright, axe-core, ESLint, TypeScript та їхні залежності (MIT, Apache-2.0, ISC, BSD, BlueOak-1.0.0, MPL-2.0, CC-BY-4.0). У збірку вони не потрапляють.

Перевірка парсерів: `pymavlink` (LGPL-3.0) і `blackbox-tools` (GPL-3.0) запускаються окремо, у репозиторії їх немає.
