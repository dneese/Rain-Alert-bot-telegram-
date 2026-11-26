// Конфігурація нового воркера «PogodaAlert_bot».
// Усі значення можна перевизначити через vars/секрети воркера.

const num = (v, d) => (v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v));

export function buildConfig(env = {}) {
  return {
    version: env.BOT_VERSION || '2.0.0',

    telegram: {
      token: env.TELEGRAM_BOT_TOKEN || env.BOT_TOKEN || '',
      apiBase: env.TELEGRAM_API_BASE || 'https://api.telegram.org',
      timeoutMs: num(env.TELEGRAM_TIMEOUT_MS, 15000),
      maxRetries: num(env.TELEGRAM_MAX_RETRIES, 3),
      // м'який лімітер: Telegram дає ~30 повідомлень/сек для ботів
      messagesPerSecond: num(env.TELEGRAM_MESSAGES_PER_SEC, 25),
    },

    forecast: {
      days: num(env.FORECAST_DAYS, 3),              // сьогодні + 2 дні
      cacheTtlMs: num(env.OM_CACHE_TTL_MS, 2 * 60 * 60 * 1000),
      cacheKeepMs: num(env.OM_CACHE_KEEP_MS, 6 * 60 * 60 * 1000),
      clusterGrid: num(env.CLUSTER_GRID_DEG, 0.1),  // ~10 км
      maxCoordsPerRequest: num(env.OM_MAX_COORDS, 50),
      timeoutMs: num(env.OPEN_METEO_TIMEOUT_MS, 15000),
      retries: num(env.OPEN_METEO_RETRIES, 2),
      fallbackTz: env.TIMEZONE || 'Europe/Kyiv',
    },

    // OpenWeatherMap: ключ належить КОРИСТУВАЧЕВІ (див. settings.owm_key).
    // Глобального ключа бота немає — щоб не витрачати чужі квоти.
    owm: {
      timeoutMs: num(env.OWM_TIMEOUT_MS, 12000),
    },

    alerts: {
      soonWindowHours: num(env.SOON_WINDOW_HOURS, 3),   // наскільки заздалегідь попереджаємо
      candidateDelayMs: num(env.SOON_CANDIDATE_MS, 10 * 60 * 1000),
      cardTtlHours: num(env.ALERT_TTL_HOURS, 36),       // оновлюємо блок за 12 год до ліміту Telegram
      cardDeadHours: num(env.ALERT_DEAD_HOURS, 47),     // далі Telegram точно не видалить
      staleStampMs: num(env.STALE_STAMP_MS, 6 * 60 * 60 * 1000),
      futureStaleMs: num(env.FUTURE_STALE_MS, 12 * 60 * 60 * 1000),
      sendConcurrency: num(env.SEND_CONCURRENCY, 10),
      cronLockMs: num(env.CRON_LOCK_MS, 10 * 60 * 1000),
      defaultIntervalMin: num(env.DEFAULT_INTERVAL_MIN, 15),
      maxIntervalMin: num(env.MAX_INTERVAL_MIN, 120),
      defaultLeadHours: num(env.DEFAULT_LEAD_HOURS, 3),
      maxLeadHours: num(env.MAX_LEAD_HOURS, 12),
    },

    // Пороги небезпеки (наближено до української шкали попереджень).
    thresholds: {
      rainMm: num(env.RAIN_THRESHOLD_MM, 0.5),          // мінімум для «опади»
      rainOrangeMm: num(env.RAIN_ORANGE_MM_H, 7),
      rainRedMm: num(env.RED_RAIN_MM_H, 15),
      snowCm: num(env.SNOW_YELLOW_CM_H, 1),
      snowOrangeCm: num(env.SNOW_ORANGE_CM_H, 3),
      snowRedCm: num(env.SNOW_RED_CM_H, 6),
      windYellowKmh: num(env.WIND_YELLOW_KMH, 50),
      windOrangeKmh: num(env.WIND_ORANGE_KMH, 70),
      windRedKmh: num(env.WIND_REED_KMH, 90),
      heatYellowC: num(env.HEAT_YELLOW_C, 30),
      heatOrangeC: num(env.HEAT_ORANGE_C, 35),
      heatRedC: num(env.HEAT_RED_C, 39),
      coldYellowC: num(env.COLD_YELLOW_C, -12),
      coldOrangeC: num(env.COLD_ORANGE_C, -20),
      coldRedC: num(env.COLD_RED_C, -26),
      fogM: num(env.FOG_METERS, 500),
    },
  };
}

export const TOPIC_KEYS = ['forecast', 'alerts', 'locations', 'settings', 'about'];

export const PHENOMENA = ['rain', 'snow', 'storm', 'wind', 'heat', 'cold'];

export default buildConfig;
