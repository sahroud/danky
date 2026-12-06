import { LocalNotifications } from '@capacitor/local-notifications';
import { TextToSpeech } from '@capacitor-community/text-to-speech';

const PREFIX_MIN = 21000;
const PREFIX_MAX = 21999;
const CHANNEL_ID = 'sahroud-gam-be-gam-sound-v5';
let lastSignature = '';
let syncing = false;

const isAndroid = () =>
  !!window.Capacitor?.isNativePlatform?.() &&
  window.Capacitor?.getPlatform?.() === 'android';

const toLatinDigits = value =>
  String(value).replace(/[۰-۹٠-٩]/g, d =>
    '۰۱۲۳۴۵۶۷۸۹'.indexOf(d) >= 0
      ? String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
      : String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))
  );

function getTodayTasks() {
  const rows = [...document.querySelectorAll('#timeline .task')];
  const now = new Date();
  const result = [];
  for (const row of rows) {
    const label = row.querySelector('b')?.textContent?.trim();
    const clock = toLatinDigits(row.querySelector('span')?.textContent?.trim() || '');
    const match = /^(\d{1,2}):(\d{2})$/.exec(clock);
    if (!label || !match) continue;
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(),
      Number(match[1]), Number(match[2]), 0, 0);
    if (at.getTime() > now.getTime() + 5000) result.push({ label, at });
  }
  return result;
}

function getPhaseTasks() {
  const result = [];
  try {
    const current = JSON.parse(localStorage.getItem('sahroud_gts_currentActivity') || 'null');
    if (!current?.phase || !Number.isFinite(current.phaseEndsAt)) return result;
    const end = new Date(current.phaseEndsAt);
    if (end.getTime() <= Date.now() + 5000) return result;
    if (current.phase === 'studying') {
      result.push({ label: 'پایان زمان مطالعه', at: end });
      const restEnd = new Date(end.getTime() + Math.max(1, Number(current.breakMinutes) || 15) * 60000);
      result.push({ label: 'پایان زمان استراحت', at: restEnd });
    } else if (current.phase === 'resting') {
      result.push({ label: 'پایان زمان استراحت', at: end });
    }
  } catch (error) {
    console.warn('Could not read current study phase:', error);
  }
  return result;
}

function stableId(label, at) {
  let hash = 2166136261;
  const source = label + '|' + at.toISOString().slice(0, 16);
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return PREFIX_MIN + (Math.abs(hash >>> 0) % (PREFIX_MAX - PREFIX_MIN + 1));
}

async function ensureChannel() {
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'زنگ برنامه - نسخه جدید',
      description: 'صدای یادآور پایان مطالعه و استراحت و فعالیت‌های برنامه',
      importance: 4,
      visibility: 1,
      sound: 'notification.wav',
      vibration: true
    });
  } catch (error) {
    console.warn('Notification channel setup:', error);
  }
}

async function scheduleToday(force = false) {
  if (!isAndroid() || syncing) return;
  const tasks = [...getTodayTasks(), ...getPhaseTasks()];
  const signature = tasks.map(x => x.label + '@' + x.at.toISOString()).join('|');
  if (!force && signature === lastSignature) return;
  syncing = true;
  try {
    const permission = await LocalNotifications.checkPermissions();
    if (permission.display !== 'granted') return;
    await ensureChannel();
    const pending = await LocalNotifications.getPending();
    const owned = (pending.notifications || []).filter(n =>
      n.id >= PREFIX_MIN && n.id <= PREFIX_MAX
    );
    if (owned.length) {
      await LocalNotifications.cancel({ notifications: owned.map(n => ({ id: n.id })) });
    }
    if (tasks.length) {
      const notifications = tasks.map(({ label, at }) => ({
        id: stableId(label, at),
        title: 'گام‌به‌گام تا موفقیت',
        body: 'زمان ' + label + ' رسیده است.',
        schedule: { at, allowWhileIdle: true },
        channelId: CHANNEL_ID,
        sound: 'notification.wav'
      }));
      await LocalNotifications.schedule({ notifications });
    }
    lastSignature = signature;
    const status = document.getElementById('voiceTestStatus') || document.getElementById('feedback');
    if (status) {
      status.textContent = 'یادآورهای گوشی برای ' + tasks.length + ' زمان آینده تنظیم شد.';
      status.classList.remove('hidden');
    }
  } catch (error) {
    console.error('Could not schedule local notifications:', error);
    const status = document.getElementById('voiceTestStatus') || document.getElementById('feedback');
    if (status) {
      status.textContent = 'تنظیم زنگ گوشی ناموفق بود: ' + (error?.message || error);
      status.classList.remove('hidden');
    }
  } finally {
    syncing = false;
  }
}

async function requestAndSchedule() {
  if (!isAndroid()) return;
  try {
    const permission = await LocalNotifications.requestPermissions();
    if (permission.display === 'granted') {
      lastSignature = '';
      await scheduleToday(true);
    } else {
      const status = document.getElementById('voiceTestStatus') || document.getElementById('feedback');
      if (status) {
        status.textContent = 'مجوز اعلان داده نشد؛ از تنظیمات گوشی مجوز اعلان برنامه را فعال کن.';
        status.classList.remove('hidden');
      }
    }
  } catch (error) {
    console.error('Notification permission request failed:', error);
  }
}

async function testNotificationSound() {
  if (!isAndroid()) return;
  try {
    const permission = await LocalNotifications.requestPermissions();
    if (permission.display !== 'granted') throw new Error('مجوز اعلان فعال نیست.');
    await ensureChannel();
    await LocalNotifications.schedule({
      notifications: [{
        id: 22999,
        title: 'آزمایش صدای زنگ',
        body: 'این اعلان باید با صدای دو نت زنگ پخش شود.',
        schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true },
        channelId: CHANNEL_ID,
        sound: 'notification.wav'
      }]
    });
    const status = document.getElementById('voiceTestStatus') || document.getElementById('feedback');
    if (status) {
      status.textContent = 'سه ثانیه دیگر زنگ آزمایشی پخش می‌شود؛ صدای اعلان گوشی را بررسی کن.';
      status.classList.remove('hidden');
    }
  } catch (error) {
    const status = document.getElementById('voiceTestStatus') || document.getElementById('feedback');
    if (status) {
      status.textContent = 'آزمایش زنگ ناموفق بود: ' + (error?.message || error);
      status.classList.remove('hidden');
    }
  }
}

async function speakPersian(text) {
  const status = document.getElementById('voiceTestStatus') || document.getElementById('feedback');
  const show = message => {
    if (status) {
      status.textContent = message;
      status.classList.remove('hidden');
    }
  };
  try {
    const supported = await TextToSpeech.getSupportedLanguages();
    const languages = Array.isArray(supported?.languages) ? supported.languages : [];
    const candidates = ['fa-IR', 'fa'];
    let persian = candidates.find(wanted =>
      languages.some(lang => lang.toLowerCase() === wanted.toLowerCase())
    );
    if (!persian) {
      const voicesResult = await TextToSpeech.getSupportedVoices().catch(() => ({ voices: [] }));
      const voices = Array.isArray(voicesResult?.voices) ? voicesResult.voices : [];
      const faVoice = voices.find(v => /^fa([-_]|$)/i.test(v?.lang || ''));
      if (faVoice?.lang) persian = faVoice.lang;
    }
    if (!persian) {
      show('موتور گفتار گوشی صدای فارسی را در دسترس ندارد. صفحه نصب/تنظیم موتور گفتار باز می‌شود؛ صدای فارسی را نصب کنید و دوباره آزمایش کنید.');
      try { await TextToSpeech.openInstall(); } catch (installError) {
        console.warn('TTS install screen unavailable:', installError);
      }
      return false;
    }
    const voicesResult = await TextToSpeech.getSupportedVoices().catch(() => ({ voices: [] }));
    const voices = Array.isArray(voicesResult?.voices) ? voicesResult.voices : [];
    const voiceIndex = voices.findIndex(v =>
      String(v?.lang || '').toLowerCase() === persian.toLowerCase()
    );
    await TextToSpeech.stop();
    await TextToSpeech.speak({
      text,
      lang: persian,
      ...(voiceIndex >= 0 ? { voice: voiceIndex } : {}),
      rate: 0.88,
      pitch: 1.0,
      volume: 1.0,
      queueStrategy: 0
    });
    show('درخواست گفتار فارسی به موتور گوشی ارسال شد (' + persian + '). اگر صدا شنیده نمی‌شود، موتور گفتار فارسی باید در تنظیمات گوشی نصب یا فعال شود.');
    return true;
  } catch (error) {
    console.error('Native Persian TTS failed:', error);
    show('پخش گفتار فارسی ناموفق بود. موتور تبدیل متن به گفتار اندروید را بررسی کنید. جزئیات: ' + (error?.message || error));
    return false;
  }
}


async function speakEnglish(text) {
  const status = document.getElementById('voiceTestStatus') || document.getElementById('feedback');
  const show = message => {
    if (status) { status.textContent = message; status.classList.remove('hidden'); }
  };
  try {
    const supported = await TextToSpeech.getSupportedLanguages();
    const languages = Array.isArray(supported?.languages) ? supported.languages : [];
    const english = ['en-US', 'en-GB', 'en'].find(wanted =>
      languages.some(lang => String(lang).toLowerCase() === wanted.toLowerCase())
    ) || languages.find(lang => /^en([-_]|$)/i.test(String(lang))) || 'en-US';
    const voicesResult = await TextToSpeech.getSupportedVoices().catch(() => ({ voices: [] }));
    const voices = Array.isArray(voicesResult?.voices) ? voicesResult.voices : [];
    const voiceIndex = voices.findIndex(v =>
      String(v?.lang || '').toLowerCase() === String(english).toLowerCase()
    );
    await TextToSpeech.stop();
    show('English voice selected (' + english + '); starting playback…');
    await TextToSpeech.speak({
      text, lang: english,
      ...(voiceIndex >= 0 ? { voice: voiceIndex } : {}),
      rate: 0.9, pitch: 1.0, volume: 1.0, queueStrategy: 0
    });
    show('English speech request completed (' + english + '). Did you hear the sentence?');
    return true;
  } catch (error) {
    console.error('Native English TTS failed:', error);
    show('English speech failed: ' + (error?.message || error));
    return false;
  }
}

window.SAHROUD_TTS = { speak: speakPersian, speakEnglish };

function start() {
  if (!isAndroid()) return;
  document.getElementById('notify')?.addEventListener('click', () => {
    setTimeout(requestAndSchedule, 0);
  });
  document.getElementById('soundTest')?.addEventListener('click', () => {
    setTimeout(testNotificationSound, 0);
  });
  document.getElementById('saveToday')?.addEventListener('click', () => {
    setTimeout(() => scheduleToday(true), 250);
  });
  document.getElementById('saveSettings')?.addEventListener('click', () => {
    setTimeout(() => scheduleToday(true), 250);
  });
  const timeline = document.getElementById('timeline');
  if (timeline) {
    new MutationObserver(() => scheduleToday()).observe(timeline, {
      childList: true, subtree: true, characterData: true
    });
  }
  window.addEventListener('sahroud:phase-changed', () => scheduleToday(true));
  scheduleToday(true);
  setInterval(() => scheduleToday(), 30000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) scheduleToday(true);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
