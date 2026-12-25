export const checks: Record<string, string> = {
  'ap-vibration': 'Vibration level', 'ap-clipping': 'Accelerometer clipping', 'ap-vibe-failsafe': 'Vibration failsafe', 'ap-ekf-variance': 'EKF trust in sensors',
  'ap-ekf-failsafe': 'EKF errors and failsafe', 'ap-lane-switch': 'EKF lane switching', 'ap-estimator-split': 'Agreement between EKF cores', 'ap-mag-interference': 'Current effect on the compass',
  'ap-compass-health': 'Compass health', 'ap-board-voltage': 'Controller supply', 'ap-attitude-divergence': 'Attitude versus command', 'ap-thrust-loss': 'Thrust reserve reported by firmware',
  'ap-crash': 'Crash reported by firmware', 'ap-cpu-load': 'Processor load', 'ap-power-cut': 'Log written to the end', 'ap-notch-missing': 'Notch filter for motor noise',
  'ap-notch-tracking': 'Notch tracking', 'log-loss': 'Lost log records', 'bf-gyro-noise': 'Gyro noise after filters', 'bf-dterm-noise': 'D-term noise', 'bf-rpm-filter': 'RPM filter operation',
  'bf-disarm': 'Reason for disarm', 'bf-gyro-saturation': 'Gyro range', 'frame-resonance': 'Fixed-frequency resonance', 'motor-noise': 'Motor rotation noise',
  'pid-oscillation': 'Self-sustained oscillation', 'step-overshoot': 'Overshoot', 'step-sluggish': 'Response speed', 'motor-saturation': 'Motor headroom',
  'motor-imbalance': 'Even motor load', 'esc-desync': 'Motor and ESC sync', 'battery-low': 'Lowest cell voltage', 'battery-resistance': 'Supply resistance',
  'battery-capacity': 'Capacity used', 'battery-cells': 'Cell count', 'gps-lost': 'Satellite presence', 'gps-quality': 'GPS quality', 'gps-jump': 'Position jumps',
  'radio-link': 'Radio link quality', 'radio-failsafe': 'Radio failsafe', 'battery-failsafe': 'Battery failsafe', 'hover-throttle': 'Hover throttle',
};
