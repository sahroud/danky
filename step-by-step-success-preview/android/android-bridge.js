import { LocalNotifications } from '@capacitor/local-notifications';
import { App } from '@capacitor/app';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { registerPlugin } from '@capacitor/core';

const AlarmSoundPicker = registerPlugin('AlarmSoundPicker');
const ReportPdf = registerPlugin('ReportPdf');
window.SAHROUDAlarmSoundPicker = AlarmSoundPicker;
window.SAHROUDReportPdf = ReportPdf;

const PREFIX_MIN = 21000;
const PREFIX_MAX = 21999;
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
    if (!current?.phase) return result;
    // New versions persist only a phase start instant and duration; derive the alarm moment internally.
    // Read legacy phaseEndsAt only to keep an in-progress session alive during an app update.
    const derivedEnd = Number.isFinite(current.phaseStartedAt) && Number.isFinite(current.phaseDurationMs)
      ? current.phaseStartedAt + current.phaseDurationMs
      : Number(current.phaseEndsAt);
    if (!Number.isFinite(derivedEnd)) return result;
    const end = new Date(derivedEnd);
    if (end.getTime() <= Date.now() + 5000) return result;
    if (current.phase === 'studying') {
      result.push({ label: 'پایان زمان مطالعه', at: end });
      if (current.hasRest !== false) {
        const restEnd = new Date(derivedEnd + Math.max(1, Number(current.breakMinutes) || 15) * 60000);
        result.push({ label: 'پایان زمان استراحت', at: restEnd });
      }
    } else if (current.phase === 'resting') {
      result.push({ label: 'پایان زمان استراحت', at: end });
    } else if (current.phase === 'awaiting-study-end') {
      // Compatibility with a legacy session that has already reached its study timer.
      result.push({ label: 'ادامه برنامه و شروع استراحت', at: new Date(Date.now() + 1000) });
    } else if (current.phase === 'awaiting-rest-end') {
      result.push({ label: 'ادامه برنامه', at: new Date(Date.now() + 1000) });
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

function getAlertVolume(){try{const v=Number(JSON.parse(localStorage.getItem('sahroud_gts_alertVolume')||'75'));return [0,25,50,75,100].reduce((best,n)=>Math.abs(n-v)<Math.abs(best-v)?n:best,75)}catch{return 75}}
async function ensureChannel(volume=getAlertVolume(),settingKey='alarmSound'){const level=Math.max(0,Math.min(100,Number(volume)||0));const wake=settingKey==='wakeAlarmSound';let selected={mode:'default'};try{selected=JSON.parse(localStorage.getItem('sahroud_gts_'+settingKey)||'{"mode":"default"}')}catch{}if(wake&&selected.mode==='default'){const channelId='sahroud-wake-default-v1';try{const result=await AlarmSoundPicker.createAlarmChannel({channelId,defaultAlarm:true,title:'زنگ بیدارباش'});if(result?.fallback!==true)return channelId}catch(error){console.warn('System wake alarm channel unavailable; using notification sound:',error)}}if((selected.mode==='system'||selected.mode==='file')&&selected.uri){try{let hash=0;for(let i=0;i<selected.uri.length;i++)hash=Math.imul(hash^selected.uri.charCodeAt(i),16777619);const channelId=(wake?'sahroud-wake-custom-':'sahroud-custom-')+(hash>>>0).toString(16)+'-'+(wake?1:level);const result=await AlarmSoundPicker.createAlarmChannel({channelId,soundUri:selected.uri,title:selected.title||'زنگ انتخابی'});if(result?.fallback!==true)return channelId;console.warn('Custom alarm unavailable; using built-in sound.')}catch(error){console.warn('Custom alarm channel failed; using built-in sound:',error)}}const channelId=(wake?'sahroud-wake-fallback-':'sahroud-gam-be-gam-v7-')+level;try{await LocalNotifications.createChannel({id:channelId,name:wake?'زنگ بیدارباش':'زنگ پیش‌فرض برنامه '+level+' درصد',description:wake?'صدای زنگ بیدارباش':'صدای پیش‌فرض یادآورهای گام‌به‌گام تا موفقیت',importance:4,visibility:1,...(wake?{}:(level>0?{sound:'notification_'+level+'.wav'}:{})),vibration:true})}catch(error){console.warn('Notification channel setup:',error)}return channelId}

async function scheduleToday(force = false) {
  if (!isAndroid() || syncing) return;
  const tasks = [...getTodayTasks(), ...getPhaseTasks()];
  const signature = tasks.map(x => x.label + '@' + x.at.toISOString()).join('|');
  if (!force && signature === lastSignature) return;
  syncing = true;
  try {
    const permission = await LocalNotifications.checkPermissions();
    if (permission.display !== 'granted') {
      const status = document.getElementById('appNotice') || document.getElementById('feedback');
      if (status) {
        status.textContent = 'اعلان‌های برنامه هنوز مجاز نیستند؛ دکمه «فعال‌سازی اعلان‌ها» را بزن و مجوز را تأیید کن.';
        status.classList.remove('hidden');
      }
      return;
    }
    const volume = getAlertVolume();
    const channelIds = {
      normal: await ensureChannel(volume, 'alarmSound'),
      wake: await ensureChannel(volume, 'wakeAlarmSound')
    };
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
        channelId: label === 'بیدار شدن' ? channelIds.wake : channelIds.normal,
        ...(label === 'بیدار شدن' ? { actionTypeId: 'wake_alarm_actions' } : {}),
      }));
      await LocalNotifications.schedule({ notifications });
    }
    lastSignature = signature;
    const status = document.getElementById('appNotice') || document.getElementById('feedback');
    if (status) {
      status.textContent = tasks.length
        ? 'زمان‌بندی انجام شد: ' + tasks.length + ' یادآور آینده در گوشی ثبت شد.'
        : 'در برنامه امروز زمان آینده‌ای برای یادآوری پیدا نشد؛ ساعت‌های برنامه را بررسی کن.';
      status.classList.remove('hidden');
    }
  } catch (error) {
    console.error('Could not schedule local notifications:', error);
    const status = document.getElementById('appNotice') || document.getElementById('feedback');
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
      let exactAlarm = 'granted';
      try {
        const exactStatus = await LocalNotifications.checkExactNotificationSetting();
        exactAlarm = exactStatus.exact_alarm;
        if (exactAlarm !== 'granted') {
          const requested = await LocalNotifications.changeExactNotificationSetting();
          exactAlarm = requested.exact_alarm;
        }
      } catch (exactError) {
        console.warn('Exact alarm permission unavailable; Android may delay reminders:', exactError);
        exactAlarm = 'denied';
      }
      lastSignature = '';
      await scheduleToday(true);
      if (exactAlarm !== 'granted') {
        const status = document.getElementById('appNotice') || document.getElementById('feedback');
        if (status) {
          status.textContent = 'برای اجرای دقیق زنگ‌ها، در تنظیمات بازشده مجوز «هشدارها و یادآورها» را فعال کن؛ در غیر این صورت ممکن است اعلان‌ها با تأخیر برسند.';
          status.classList.remove('hidden');
        }
      }
    } else {
      const status = document.getElementById('appNotice') || document.getElementById('feedback');
      if (status) {
        status.textContent = 'مجوز اعلان داده نشد؛ از تنظیمات گوشی مجوز اعلان برنامه را فعال کن.';
        status.classList.remove('hidden');
      }
    }
  } catch (error) {
    console.error('Notification permission request failed:', error);
    const status = document.getElementById('appNotice') || document.getElementById('feedback');
    if (status) {
      status.textContent = 'فعال‌سازی اعلان یا زمان‌بندی زنگ ناموفق بود: ' + (error?.message || error);
      status.classList.remove('hidden');
    }
  }
}

async function testNotificationSound() {
  if (!isAndroid()) return;
  try {
    const permission = await LocalNotifications.requestPermissions();
    if (permission.display !== 'granted') throw new Error('مجوز اعلان فعال نیست.');
    const volume = getAlertVolume();
    const channelId = await ensureChannel(volume);
    await LocalNotifications.schedule({
      notifications: [{
        id: 22999,
        title: 'آزمایش صدای زنگ',
        body: 'این اعلان باید با صدای انتخاب‌شده پخش شود.',
        schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true },
        channelId,
      }]
    });
    const status = document.getElementById('appNotice') || document.getElementById('feedback');
    if (status) {
      status.textContent = 'سه ثانیه دیگر زنگ آزمایشی پخش می‌شود؛ صدای اعلان گوشی را بررسی کن.';
      status.classList.remove('hidden');
    }
  } catch (error) {
    const status = document.getElementById('appNotice') || document.getElementById('feedback');
    if (status) {
      status.textContent = 'آزمایش زنگ ناموفق بود: ' + (error?.message || error);
      status.classList.remove('hidden');
    }
  }
}

async function shareTextFile(detail){try{const filename=String(detail?.filename||'SAHROUD-export.txt').replace(/[^\w.\-]/g,'_');const content=String(detail?.content||'');const data=btoa(unescape(encodeURIComponent(content)));const saved=await Filesystem.writeFile({path:filename,data,directory:Directory.Cache,recursive:true});await Share.share({title:filename,text:'فایل تهیه‌شده از برنامه گام‌به‌گام تا موفقیت',url:saved.uri,dialogTitle:'ارسال فایل برای مشاور'});}catch(error){console.error('Share/export failed:',error);const status=document.getElementById('appNotice')||document.getElementById('feedback');if(status){status.textContent='ارسال فایل انجام نشد: '+(error?.message||error);status.classList.remove('hidden')}}}

function start() {
  if (!isAndroid()) return;
  LocalNotifications.registerActionTypes({types:[{id:'wake_alarm_actions',actions:[{id:'stop_wake_alarm',title:'قطع زنگ و شروع روز',foreground:true}]}]}).catch(error=>console.warn('Wake alarm actions unavailable:',error));
  LocalNotifications.addListener('localNotificationActionPerformed', action => {
    if (action.actionId === 'stop_wake_alarm') {
      try { localStorage.setItem('sahroud_gts_wakeStopPending','1'); } catch {}
      window.dispatchEvent(new Event('sahroud:wake-notification-stop'));
    }
  });
  window.addEventListener('sahroud:share-file', event => { shareTextFile(event.detail); });
  const reportStatus = () => document.getElementById('appNotice') || document.getElementById('feedback');
  window.addEventListener('sahroud:save-pdf', async event => {
    const status = reportStatus();
    try {
      const result = await ReportPdf.savePdf({
        html: String(event.detail?.content || ''),
        filename: String(event.detail?.filename || 'SAHROUD-Daily-Report.pdf')
      });
      if (status) {
        status.textContent = 'گزارش PDF با موفقیت در پوشه انتخاب‌شده ذخیره شد.';
        status.classList.remove('hidden');
      }
    } catch (error) {
      console.error('PDF save failed:', error);
      if (status) { status.textContent = 'ذخیره PDF انجام نشد: ' + (error?.message || error); status.classList.remove('hidden'); }
    }
  });
  window.addEventListener('sahroud:share-pdf', async event => {
    const status = reportStatus();
    try {
      await ReportPdf.sharePdf({
        html: String(event.detail?.content || ''),
        filename: String(event.detail?.filename || 'SAHROUD-Daily-Report.pdf')
      });
      if (status) { status.textContent = 'فایل PDF برای اشتراک‌گذاری آماده شد.'; status.classList.remove('hidden'); }
    } catch (error) {
      console.error('PDF share failed:', error);
      if (status) { status.textContent = 'ارسال PDF انجام نشد: ' + (error?.message || error); status.classList.remove('hidden'); }
    }
  });
  window.addEventListener('sahroud:exit-app', async () => {
    try { await App.exitApp(); }
    catch (error) { console.error('Could not close the app:', error); }
  });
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
  window.addEventListener('sahroud:alert-volume-changed', () => { lastSignature = ''; scheduleToday(true); });
  scheduleToday(true);
  try { if(localStorage.getItem('sahroud_gts_wakeStopPending')==='1'){localStorage.removeItem('sahroud_gts_wakeStopPending');setTimeout(()=>window.dispatchEvent(new Event('sahroud:wake-notification-stop')),400);} } catch {}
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
