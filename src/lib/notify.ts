"use client";

import { isNative } from "./native";
import type { NotifyKinds, Settings } from "./db";
import { formatClock, iftarTime, isoInTz, locationOf, prayerTimes, sehriEnd } from "./prayer";
import { ramadanInfo } from "./ramadan";
import { addDays } from "./dates";
import { digits } from "./i18n";
import { contentForDay } from "@/content";

/**
 * Notifications.
 * - Android app: every reminder for the rest of Ramadan is handed to the phone in advance, so they ring
 *   on time even when the app is closed or the phone has restarted. No server is needed.
 * - Website: browsers can't ring a closed website on a schedule, so only the in-app reminders work there.
 */

export const NOTIFY_KINDS: (keyof NotifyKinds)[] = ["prayers", "sehri", "iftar", "dua", "checkin"];
const CHANNEL = "reminders";
const MIN = 60000;

type Plan = { id: number; title: string; body: string; at: Date };

async function plugin() {
  return (await import("@capacitor/local-notifications")).LocalNotifications;
}

/** Ask for permission to show notifications. Returns true if allowed. */
export async function requestNotify(): Promise<boolean> {
  try {
    if (isNative()) {
      const LN = await plugin();
      const cur = await LN.checkPermissions();
      if (cur.display === "granted") return true;
      const res = await LN.requestPermissions();
      return res.display === "granted";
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
    const LN = await plugin();
    const r = await LN.checkExactNotificationSetting();
    return r.exact_alarm === "granted";
  } catch {
    return true;
  }
}

/** Opens the phone's "Alarms and reminders" setting for this app. */
export async function openExactAlarmSetting() {
  try {
    const LN = await plugin();
    await LN.changeExactNotificationSetting();
  } catch {
    /* older Android: nothing to change */
  }
}

/** Every reminder from now to the end of this (or the coming) Ramadan. */
export function planNotifications(s: Settings, nowDate = new Date()): Plan[] {
  const bn = s.lang === "bn";
  const L = (b: string, e: string) => (bn ? b : e);
  const loc = locationOf(s);
  const today = isoInTz(nowDate, loc.tz);
  const info = ramadanInfo(today, s);
  const clock = (d: Date) => formatClock(d, loc.tz, s.lang);
  const now = nowDate.getTime();
  const N = s.notify;
  const out: Plan[] = [];

  for (let i = 0; i < 30; i++) {
    const iso = addDays(info.startISO, i);
    if (iso < addDays(today, -1)) continue;
    const n = i + 1;
    const nn = digits(n, s.lang);
    const t = prayerTimes(iso, s);
    const sehri = sehriEnd(t, s);
    const iftar = iftarTime(t, s);
    const add = (k: number, at: Date, title: string, body: string) => {
      const ms = at.getTime();
      if (ms > now + 5000 && ms < now + 45 * 24 * 60 * MIN) out.push({ id: n * 100 + k, title, body, at });
    };
    const sameMinute = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < MIN;
    const fajrJoinsSehri = N.sehri && N.prayers && sameMinute(t.fajr, sehri);
    const maghribJoinsIftar = N.iftar && N.prayers && sameMinute(t.maghrib, iftar);

    if (N.sehri) {
      add(1, new Date(sehri.getTime() - 30 * MIN), L(`সেহরি (রমাদান ${nn})`, `Sehri (Ramadan ${n})`), L(`সেহরি শেষ হতে ৩০ মিনিট বাকি, শেষ সময় ${clock(sehri)}`, `Sehri ends in 30 minutes, at ${clock(sehri)}`));
      add(
        2,
        sehri,
        L("সেহরির সময় শেষ", "Sehri has ended"),
        L("রোযার নিয়ত করুন।", "Make your intention to fast.") + (fajrJoinsSehri ? L(" ফজরের ওয়াক্ত শুরু হয়েছে।", " Fajr time has begun.") : ""),
      );
    }
    if (N.prayers) {
      const pray = (k: number, at: Date, bnName: string, bnOf: string, enName: string) =>
        add(k, at, L(bnName, enName), L(`${bnOf} ওয়াক্ত শুরু হয়েছে (${clock(at)})। নামায আদায় করে অ্যাপে টিক দিন।`, `${enName} time has begun (${clock(at)}). Tick it in the app once you've prayed.`));
      if (!fajrJoinsSehri) pray(3, t.fajr, "ফজর", "ফজরের", "Fajr");
      pray(4, t.dhuhr, "যোহর", "যোহরের", "Dhuhr");
      pray(5, t.asr, "আসর", "আসরের", "Asr");
      if (!maghribJoinsIftar) pray(6, t.maghrib, "মাগরিব", "মাগরিবের", "Maghrib");
      pray(7, t.isha, "ইশা", "ইশার", "Isha");
    }
    if (N.iftar) {
      add(8, new Date(iftar.getTime() - 10 * MIN), L(`ইফতার (রমাদান ${nn})`, `Iftar (Ramadan ${n})`), L(`ইফতারের ১০ মিনিট বাকি (${clock(iftar)})। দোয়া কবুলের সময়।`, `Iftar in 10 minutes (${clock(iftar)}). A time when dua is answered.`));
      add(
        9,
        iftar,
        L("ইফতারের সময় হয়েছে", "It's time for iftar"),
        L("ইফতারের দোয়া পড়ে রোযা খুলুন।", "Break your fast with the iftar dua.") + (maghribJoinsIftar ? L(" মাগরিবের ওয়াক্ত শুরু হয়েছে।", " Maghrib time has begun.") : ""),
      );
    }
    if (N.dua) {
      const c = contentForDay(n);
      const meaning = c.dua.meaning[s.lang];
      add(10, new Date(t.sunrise.getTime() + 60 * MIN), L(`আজকের দোয়া: ${c.theme.bn}`, `Today's dua: ${c.theme.en}`), meaning.length > 160 ? meaning.slice(0, 157) + "…" : meaning);
    }
    if (N.checkin) {
      add(11, new Date(t.isha.getTime() + 90 * MIN), L("আজকের হিসাব পূরণ করুন", "Fill in today"), L("রোযা, নামায, কুরআন ও আজকের দোয়া টিক দিতে ভুলবেন না।", "Don't forget to tick today's fast, prayers, Quran and dua."));
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

let running: Promise<void> = Promise.resolve();

/** Replace all scheduled reminders with a fresh set (Android app only). Safe to call often. */
export function syncNotifications(s: Settings) {
  if (!isNative()) return running;
  running = running.then(() => doSync(s)).catch(() => {});
  return running;
}

async function doSync(s: Settings) {
  const LN = await plugin();
  const pending = await LN.getPending();
  if (pending.notifications.length) await LN.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
  if (!s.reminders) return;
  if ((await LN.checkPermissions()).display !== "granted") return;
  await LN.createChannel({
    id: CHANNEL,
    name: s.lang === "bn" ? "নামায ও রোযার রিমাইন্ডার" : "Prayer and fasting reminders",
    description: s.lang === "bn" ? "নামায, সেহরি, ইফতার ও আজকের দোয়া" : "Prayer times, sehri, iftar and today's dua",
    importance: 5,
    visibility: 1,
    vibration: true,
    lights: true,
    lightColor: "#E0B355",
  });
  const plan = planNotifications(s);
  for (let i = 0; i < plan.length; i += 50) {
    await LN.schedule({
      notifications: plan.slice(i, i + 50).map((p) => ({
        id: p.id,
        title: p.title,
        body: p.body,
        largeBody: p.body,
        channelId: CHANNEL,
        smallIcon: "ic_stat_notify",
        iconColor: "#E0B355",
        autoCancel: true,
        schedule: { at: p.at, allowWhileIdle: true },
      })),
    });
  }
}
