"use client";

import { isNative } from "./native";
import { defaultSettings, type NotifyKinds, type Settings } from "./db";
import { formatClock, iftarTime, isoInTz, locationOf, prayerTimes, sehriEnd } from "./prayer";
import { dayIndexFor, ramadanInfo } from "./ramadan";
import { addDays, diffDays } from "./dates";
import { digits } from "./i18n";
import { contentForDay, duaArabic, hadithRef, surahName, verse } from "@/content";
import { IFTAR_DUA } from "@/content/days";

/**
 * Notifications.
 * - Android app: the reminders for the next WINDOW days are handed to the phone in advance, so they ring on
 *   time even when the app is closed or the phone has restarted. The plan is renewed every time the app opens.
 *   Prayer times, and the day's dua, ayah and hadith, come every day of the year; sehri, iftar and the night
 *   check-in only in Ramadan.
 * - Website: browsers can't ring a closed website on a schedule, so only the in-app reminders work there.
 */

export const NOTIFY_KINDS: (keyof NotifyKinds)[] = ["prayers", "sehri", "iftar", "dua", "ayat", "hadith", "checkin"];
const CHANNEL = "reminders";
const MIN = 60000;
const WINDOW = 20; // days planned ahead; Android allows about 500 pending alarms per app
const STATUS_KEY = "rp-notify-status";

export type Plan = { id: number; title: string; body: string; long?: string; at: Date; kind: keyof NotifyKinds | "keepalive" };
export type NotifyStatus = { at: number; count: number; next?: { title: string; at: number }; upcoming?: { title: string; at: number }[]; exact?: boolean; error?: string; permission?: string };

async function plugin() {
  return (await import("@capacitor/local-notifications")).LocalNotifications;
}

/** Settings saved by an older version may lack newer kinds: fill them in. */
export function notifyKinds(s: Settings): NotifyKinds {
  return { ...defaultSettings().notify, ...(s.notify || {}) };
}

/** "granted" | "denied" | "prompt" for showing notifications. */
export async function notifyPermission(): Promise<string> {
  try {
    if (isNative()) return (await (await plugin()).checkPermissions()).display;
    if (!("Notification" in window)) return "denied";
    return Notification.permission === "default" ? "prompt" : Notification.permission;
  } catch {
    return "denied";
  }
}

/** Ask for permission to show notifications. Returns true if allowed. */
export async function requestNotify(): Promise<boolean> {
  try {
    if (isNative()) {
      const LN = await plugin();
      if ((await LN.checkPermissions()).display === "granted") return true;
      return (await LN.requestPermissions()).display === "granted";
    }
    if (!("Notification" in window)) return false;
    if (Notification.permission === "granted") return true;
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

/** Android 12+: whether reminders may ring at the exact minute (otherwise the phone may delay them). */
export async function exactAlarmsAllowed(): Promise<boolean> {
  if (!isNative()) return true;
  try {
    return (await (await plugin()).checkExactNotificationSetting()).exact_alarm === "granted";
  } catch {
    return true;
  }
}

/** Opens the phone's "Alarms and reminders" setting for this app. */
export async function openExactAlarmSetting() {
  try {
    await (await plugin()).changeExactNotificationSetting();
  } catch {
    /* older Android: nothing to change */
  }
}

export function readNotifyStatus(): NotifyStatus | null {
  try {
    return JSON.parse(localStorage.getItem(STATUS_KEY) || "null");
  } catch {
    return null;
  }
}
function writeStatus(st: NotifyStatus) {
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(st));
    window.dispatchEvent(new Event("rp-notify-status"));
  } catch {
    /* ignore */
  }
}

const cut = (s: string, n = 170) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Every reminder from now for the next WINDOW days. */
export function planNotifications(s: Settings, nowDate = new Date()): Plan[] {
  const lang = s.lang;
  const bn = lang === "bn";
  const L = (b: string, e: string) => (bn ? b : e);
  const loc = locationOf(s);
  const today = isoInTz(nowDate, loc.tz);
  const startISO = ramadanInfo(today, s).startISO;
  const clock = (d: Date) => formatClock(d, loc.tz, lang);
  const now = nowDate.getTime();
  const N = notifyKinds(s);
  const out: Plan[] = [];

  for (let i = 0; i < WINDOW; i++) {
    const iso = addDays(today, i);
    const n = dayIndexFor(iso, startISO);
    const ramadan = n >= 1 && n <= 30;
    const nn = digits(n, lang);
    // outside Ramadan the day's dua, ayah and hadith go round the 30 days of content
    const c = contentForDay(ramadan ? n : (((diffDays(iso, "2026-01-01") % 30) + 30) % 30) + 1);
    const t = prayerTimes(iso, s);
    const sehri = sehriEnd(t, s);
    const iftar = iftarTime(t, s);
    const add = (k: number, kind: Plan["kind"], at: Date, title: string, body: string, long?: string) => {
      const ms = at.getTime();
      if (ms > now + 5000) out.push({ id: (i + 1) * 100 + k, kind, title, body, long, at });
    };
    const sameMinute = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < MIN;
    const fajrJoinsSehri = ramadan && N.sehri && N.prayers && sameMinute(t.fajr, sehri);
    const maghribJoinsIftar = ramadan && N.iftar && N.prayers && sameMinute(t.maghrib, iftar);

    if (ramadan && N.sehri) {
      add(
        1,
        "sehri",
        new Date(sehri.getTime() - 30 * MIN),
        L(`সেহরির সময় (রমাদান ${nn})`, `Time for sehri (Ramadan ${n})`),
        L(`সেহরি শেষ হতে ৩০ মিনিট বাকি, শেষ সময় ${clock(sehri)}।`, `Sehri ends in 30 minutes, at ${clock(sehri)}.`),
        L(
          `সেহরি শেষ হতে ৩০ মিনিট বাকি, শেষ সময় ${clock(sehri)}।\nনবীজি ﷺ বলেছেন: "তোমরা সেহরি খাও, কেননা সেহরিতে বরকত রয়েছে।" (বুখারি ১৯২৩, মুসলিম ১০৯৫)`,
          `Sehri ends in 30 minutes, at ${clock(sehri)}.\nThe Prophet ﷺ said: "Eat sehri, for in sehri there is blessing." (Bukhari 1923, Muslim 1095)`,
        ),
      );
      add(
        2,
        "sehri",
        sehri,
        L("সেহরির সময় শেষ", "Sehri has ended"),
        L("আজকের রোযার নিয়ত করুন।", "Make your intention for today's fast.") + (fajrJoinsSehri ? L(" ফজরের ওয়াক্ত শুরু হয়েছে।", " Fajr time has begun.") : ""),
      );
    }
    if (N.prayers) {
      const pray = (k: number, at: Date, bnName: string, bnOf: string, enName: string) =>
        add(k, "prayers", at, L(`${bnOf} সময় হয়েছে`, `Time for ${enName}`), L(`${bnOf} ওয়াক্ত শুরু হয়েছে (${clock(at)})।` + (ramadan ? " নামায আদায় করে অ্যাপে টিক দিন।" : ""), `${enName} time has begun (${clock(at)}).` + (ramadan ? " Tick it in the app once you've prayed." : "")));
      if (!fajrJoinsSehri) pray(3, t.fajr, "ফজর", "ফজরের", "Fajr");
      pray(4, t.dhuhr, "যোহর", "যোহরের", "Dhuhr");
      pray(5, t.asr, "আসর", "আসরের", "Asr");
      if (!maghribJoinsIftar) pray(6, t.maghrib, "মাগরিব", "মাগরিবের", "Maghrib");
      pray(7, t.isha, "ইশা", "ইশার", "Isha");
    }
    if (ramadan && N.iftar) {
      add(8, "iftar", new Date(iftar.getTime() - 10 * MIN), L(`ইফতারের ১০ মিনিট বাকি`, `Iftar in 10 minutes`), L(`ইফতার ${clock(iftar)}। ইফতারের আগমুহূর্ত দোয়া কবুলের সময়, দোয়া করুন।`, `Iftar is at ${clock(iftar)}. The moments before iftar are a time when dua is answered.`));
      const duaLong = `${IFTAR_DUA.ar}\n${bn ? IFTAR_DUA.bnPron : IFTAR_DUA.translit}\n${IFTAR_DUA.meaning[lang]} (${hadithRef(IFTAR_DUA.ref, lang)})`;
      add(
        9,
        "iftar",
        iftar,
        L("ইফতারের সময় হয়েছে", "It's time for iftar") + (maghribJoinsIftar ? L(" · মাগরিব", " · Maghrib") : ""),
        L(`ইফতারের দোয়া: ${IFTAR_DUA.bnPron}`, `Iftar dua: ${IFTAR_DUA.translit}`),
        L("ইফতারের দোয়া পড়ে রোযা খুলুন:\n", "Break your fast with the iftar dua:\n") + duaLong,
      );
    }
    if (N.dua) {
      const pron = bn ? c.dua.bnPron : c.dua.translit;
      add(
        10,
        "dua",
        new Date(t.sunrise.getTime() + 60 * MIN),
        ramadan ? L(`আজকের দোয়া (রমাদান ${nn}): ${c.theme.bn}`, `Today's dua (Ramadan ${n}): ${c.theme.en}`) : L(`আজকের দোয়া: ${c.theme.bn}`, `Today's dua: ${c.theme.en}`),
        cut(c.dua.meaning[lang]),
        `${duaArabic(c.dua)}\n${pron}\n${c.dua.meaning[lang]}`,
      );
    }
    if (N.ayat) {
      const v = verse(c.verse.s, c.verse.from);
      if (v) {
        const ref = `${surahName(c.verse.s, lang)} ${digits(`${c.verse.s}:${c.verse.from}`, lang)}`;
        const tr = bn ? v.bn : v.en;
        add(12, "ayat", new Date(t.dhuhr.getTime() + 40 * MIN), L(`আজকের আয়াত · ${ref}`, `Today's ayah · ${ref}`), cut(tr), `${v.ar}\n${tr}`);
      }
    }
    if (N.hadith) {
      const tx = c.hadith.text[lang];
      add(13, "hadith", new Date(t.asr.getTime() + 40 * MIN), L("আজকের হাদিস", "Today's hadith"), cut(tx), `${tx}\n(${hadithRef(c.hadith.ref, lang)})`);
    }
    if (ramadan && N.checkin) {
      add(11, "checkin", new Date(t.isha.getTime() + 90 * MIN), L("আজকের হিসাব পূরণ করুন", "Fill in today"), L("রোযা, নামায, কুরআন তিলাওয়াত ও আজকের দোয়া টিক দিতে ভুলবেন না।", "Don't forget to tick today's fast, prayers, Quran and dua."));
    }
  }
  // If the app isn't opened for a while, the plan runs out: one last note asks to open it.
  if (out.length) {
    const last = out[out.length - 1].at;
    const lastDay = addDays(today, WINDOW - 1);
    const t = prayerTimes(lastDay, s);
    if (t.isha.getTime() > last.getTime() - 24 * 60 * MIN) out.push({ id: 99, kind: "keepalive", title: L("রমাদান প্ল্যানার খুলুন", "Open Ramadan Planner"), body: L("পরের দিনগুলোর নোটিফিকেশন চালু রাখতে একবার অ্যাপটি খুলুন।", "Open the app once to keep the reminders coming for the days ahead."), at: new Date(t.isha.getTime() + 120 * MIN) });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

let running: Promise<void> = Promise.resolve();
let askedThisSession = false;

/** Replace all scheduled reminders with a fresh set (Android app only). Safe to call often. */
export function syncNotifications(s: Settings) {
  if (!isNative()) return running;
  running = running.then(() => doSync(s));
  return running;
}

async function doSync(s: Settings) {
  try {
    const LN = await plugin();
    const pending = await LN.getPending();
    if (pending.notifications.length) await LN.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    if (!s.reminders) {
      writeStatus({ at: Date.now(), count: 0 });
      return;
    }
    let perm = (await LN.checkPermissions()).display;
    // Turned on in an older version, before the app asked Android for permission: ask now (once per session).
    if (perm !== "granted" && perm !== "denied" && !askedThisSession) {
      askedThisSession = true;
      perm = (await LN.requestPermissions()).display;
    }
    if (perm !== "granted") {
      writeStatus({ at: Date.now(), count: 0, permission: perm });
      return;
    }
    await LN.createChannel({
      id: CHANNEL,
      name: s.lang === "bn" ? "নামায ও রোযার রিমাইন্ডার" : "Prayer and fasting reminders",
      description: s.lang === "bn" ? "নামায, সেহরি, ইফতার, দোয়া, আয়াত ও হাদিস" : "Prayer times, sehri, iftar, dua, ayah and hadith",
      importance: 5,
      visibility: 1,
      vibration: true,
    });
    // Ask for exact alarms only when they're already allowed. Otherwise the plugin opens Android's
    // "Alarms and reminders" screen on every schedule call, which stalls this background plan.
    const exact = await exactAlarmsAllowed();
    const plan = planNotifications(s);
    for (let i = 0; i < plan.length; i += 40) {
      await withTimeout(LN.schedule({ notifications: plan.slice(i, i + 40).map((p) => toNative(p, exact)) }), 20000);
    }
    const after = await LN.getPending();
    const up = plan.slice(0, 3).map((p) => ({ title: p.title, at: p.at.getTime() }));
    writeStatus({ at: Date.now(), count: after.notifications.length, permission: perm, exact, next: up[0], upcoming: up });
  } catch (e) {
    writeStatus({ at: Date.now(), count: 0, error: String((e as Error)?.message || e) });
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timed out")), ms))]);
}

function toNative(p: Plan, exact: boolean) {
  return {
    isExactNotification: exact,
    id: p.id,
    title: p.title,
    body: p.body,
    largeBody: p.long || p.body,
    channelId: CHANNEL,
    smallIcon: "ic_stat_notify",
    iconColor: "#E0B355",
    autoCancel: true,
    schedule: { at: p.at, allowWhileIdle: true },
  };
}

/** Sends one notification after `seconds` (5 to check while the app is open, 60 to check with it closed). */
export async function testNotification(s: Settings, seconds = 5): Promise<boolean> {
  const bn = s.lang === "bn";
  if (!isNative()) {
    if (!(await requestNotify())) return false;
    setTimeout(() => {
      try {
        new Notification(bn ? "রমাদান প্ল্যানার" : "Ramadan Planner", { body: bn ? "নোটিফিকেশন ঠিকমতো কাজ করছে।" : "Notifications are working.", icon: "/icon-192.png" });
      } catch {
        /* ignore */
      }
    }, seconds * 1000);
    return true;
  }
  try {
    if (!(await requestNotify())) return false;
    const LN = await plugin();
    await LN.createChannel({ id: CHANNEL, name: bn ? "নামায ও রোযার রিমাইন্ডার" : "Prayer and fasting reminders", importance: 5, visibility: 1, vibration: true });
    const exact = await exactAlarmsAllowed();
    const closed = seconds > 30;
    await LN.schedule({
      notifications: [
        toNative(
          {
            id: closed ? 9998 : 9999,
            kind: "keepalive",
            title: bn ? "রমাদান প্ল্যানার" : "Ramadan Planner",
            body: closed
              ? bn
                ? "অ্যাপ বন্ধ থাকা অবস্থায়ও নোটিফিকেশন এসেছে। নামাযের সময় এভাবেই জানানো হবে।"
                : "This arrived with the app closed. Prayer times will arrive like this."
              : bn
                ? "নোটিফিকেশন ঠিকমতো কাজ করছে। নামাযের সময় এভাবেই জানানো হবে।"
                : "Notifications are working. Prayer times will arrive like this.",
            at: new Date(Date.now() + seconds * 1000),
          },
          exact,
        ),
      ],
    });
    return true;
  } catch {
    return false;
  }
}
