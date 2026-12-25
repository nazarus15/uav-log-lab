/** Нейтральна назва перевірки: для норми, браку даних, вправи й журналу, де заголовок проблеми збивав би з пантелику. */
export const checks: Record<string, string> = {
  'ap-vibration': 'Рівень вібрації', 'ap-clipping': 'Удари в межу акселерометра', 'ap-vibe-failsafe': 'Захист від вібрацій', 'ap-ekf-variance': 'Довіра EKF до датчиків',
  'ap-ekf-failsafe': 'Помилки та failsafe EKF', 'ap-lane-switch': 'Перемикання ядер EKF', 'ap-estimator-split': 'Згода між ядрами EKF', 'ap-mag-interference': 'Вплив струму на компас',
  'ap-compass-health': 'Справність компаса', 'ap-board-voltage': 'Живлення плати', 'ap-attitude-divergence': 'Кут проти команди', 'ap-thrust-loss': 'Запас тяги за даними прошивки',
  'ap-crash': 'Падіння за даними прошивки', 'ap-cpu-load': 'Завантаження процесора', 'ap-power-cut': 'Чи дописано лог до кінця', 'ap-notch-missing': 'Notch-фільтр від шуму моторів',
  'ap-notch-tracking': 'Чи стежить notch за моторами', 'log-loss': 'Втрати записів у лозі', 'bf-gyro-noise': 'Шум гіроскопа після фільтрів', 'bf-dterm-noise': 'Шум D-term', 'bf-rpm-filter': 'Робота RPM-фільтра',
  'bf-disarm': 'Причина вимкнення моторів', 'bf-gyro-saturation': 'Межа гіроскопа', 'frame-resonance': 'Резонанс на сталій частоті', 'motor-noise': 'Шум від обертання моторів',
  'pid-oscillation': 'Самовільні коливання', 'step-overshoot': 'Перерегулювання', 'step-sluggish': 'Швидкість відгуку', 'motor-saturation': 'Запас моторів до максимуму',
  'motor-imbalance': 'Рівномірність навантаження моторів', 'esc-desync': 'Синхронізація моторів та ESC', 'battery-low': 'Найнижча напруга банки', 'battery-resistance': 'Опір живлення',
  'battery-capacity': 'Витрата ємності', 'battery-cells': 'Кількість банок', 'gps-lost': 'Наявність супутників', 'gps-quality': 'Якість GPS', 'gps-jump': 'Стрибки позиції',
  'radio-link': 'Якість звʼязку з пультом', 'radio-failsafe': 'Failsafe звʼязку', 'battery-failsafe': 'Захист батареї', 'hover-throttle': 'Газ у висінні',
};

/** Несправність без чисел: для вправи й журналу. Решта правил має заголовок без змінних. */
export const faults: Record<string, string> = {
  'ap-vibration': 'Сильна вібрація', 'ap-clipping': 'Акселерометр упирається в межу', 'ap-lane-switch': 'EKF перемикає ядра', 'ap-mag-interference': 'Струм збиває компас',
  'ap-attitude-divergence': 'Борт не слухається команди', 'ap-notch-missing': 'Шум моторів без notch-фільтра', 'bf-gyro-noise': 'Шум гіроскопа проходить крізь фільтри', 'bf-dterm-noise': 'D-term передає шум моторам',
  'frame-resonance': 'Резонанс рами', 'motor-noise': 'Сильний шум від обертання моторів', 'pid-oscillation': 'Борт коливається сам', 'step-overshoot': 'Завелике перерегулювання', 'step-sluggish': 'Повільний відгук',
  'motor-imbalance': 'Мотори навантажені нерівно', 'esc-desync': 'Мотор утратив синхронізацію', 'battery-low': 'Банка глибоко просідала', 'battery-resistance': 'Великий опір живлення', 'battery-cells': 'Напруга не відповідає профілю', 'gps-jump': 'Стрибки позиції',
};
