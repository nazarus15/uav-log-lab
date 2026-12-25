/** Серійний номер процесора, який ArduPilot пише після назви плати: три шістнадцяткові слова (AP_HAL get_system_id). */
const UID = /\s*[0-9A-F]{32}\b|\s*\b[0-9A-F]{8}[ -]?[0-9A-F]{8}[ -]?[0-9A-F]{8}\b/gi;
/** Градуси з пʼятьма й більше знаками — точність до метра. */
const DEGREES = /-?\b\d{1,3}\.\d{5,}\b/g;

/** Текст повідомлення без серійного номера й координат. */
export const withoutIds = (s: string): string => s.replace(UID, '').replace(DEGREES, '…');

/** Параметри, що зберігають місце або серійний номер: до моделі й порівняння вони не потрапляють. */
export const isPrivateParam = (name: string): boolean =>
  /(^|_)(LAT|LNG|LON|LATITUDE|LONGITUDE|SERIAL_NUM)$/i.test(name) || /^SIM_/.test(name) || /^(mcu_id|signature|name|craft_name|pilot_name)$/.test(name);
