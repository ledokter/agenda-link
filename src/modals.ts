import { App, FuzzySuggestModal, Modal, Notice, Setting, getLanguage } from "obsidian";
import type { GEvent } from "./google";
import { t } from "./i18n";

export type Choice = GEvent | "new";

const pad = (n: number): string => String(n).padStart(2, "0");
/** Local date as YYYY-MM-DD, the format of <input type="date"> and of Google all-day events. */
const ymd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local time as HH:mm, the format of <input type="time">. */
const hm = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** Parses a YYYY-MM-DD date (and optional HH:mm time) as local time. */
function localDate(date: string, time = "00:00"): Date {
	const [y, m, d] = date.split("-").map(Number);
	const [h, min] = time.split(":").map(Number);
	return new Date(y, m - 1, d, h || 0, min || 0);
}

function label(e: GEvent): string {
	const opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" };
	let when = "";
	if (e.start?.dateTime) {
		when = new Date(e.start.dateTime).toLocaleString(getLanguage(), { ...opts, hour: "2-digit", minute: "2-digit" });
	} else if (e.start?.date) {
		when = localDate(e.start.date).toLocaleDateString(getLanguage(), opts);
	}
	const loc = e.location ? `  (${e.location})` : "";
	return `${when}  ${e.summary || t("picker.untitled")}${loc}`;
}

export class EventPicker extends FuzzySuggestModal<Choice> {
	constructor(app: App, private events: GEvent[], days: number, private done: (c: Choice) => void) {
		super(app);
		this.setPlaceholder(t("picker.placeholder", { days, count: events.length }));
	}
	getItems(): Choice[] { return ["new", ...this.events]; }
	getItemText(c: Choice): string { return c === "new" ? t("picker.new") : label(c); }
	onChooseItem(c: Choice): void { this.done(c); }
}

export interface NewEvent {
	summary: string;
	description: string;
	start: { date?: string; dateTime?: string };
	end: { date?: string; dateTime?: string };
	reminders: NonNullable<GEvent["reminders"]>;
}

// Reminder choices, in minutes before the start. "default" keeps the calendar's own reminders.
const REMINDERS = ["default", "none", "0", "5", "10", "15", "30", "60", "120", "1440", "10080"];

function reminderLabel(v: string): string {
	if (v === "default") return t("new.reminder.default");
	if (v === "none") return t("new.reminder.none");
	const m = Number(v);
	if (m === 0) return t("new.reminder.atStart");
	if (m % 1440 === 0) return t(m === 1440 ? "new.reminder.day" : "new.reminder.days", { n: m / 1440 });
	if (m % 60 === 0) return t(m === 60 ? "new.reminder.hour" : "new.reminder.hours", { n: m / 60 });
	return t("new.reminder.minutes", { n: m });
}

export class NewEventModal extends Modal {
	constructor(app: App, private title: string, private done: (e: NewEvent) => void) { super(app); }

	onOpen(): void {
		const { contentEl } = this;
		this.setTitle(t("new.heading"));
		let title = this.title;
		const next = new Date();
		next.setHours(next.getHours() + 1, 0, 0, 0);
		let date = ymd(next);
		let start = hm(next);
		let end = hm(new Date(next.getTime() + 3600_000));
		let allDay = false;
		let description = "";
		let reminder = "default";

		new Setting(contentEl).setName(t("new.title")).addText((c) => c.setValue(title).onChange((v) => (title = v)));
		new Setting(contentEl).setName(t("new.date")).addText((c) => {
			c.inputEl.type = "date";
			c.setValue(date).onChange((v) => (date = v));
		});
		const times: Setting[] = [];
		new Setting(contentEl).setName(t("new.allDay")).addToggle((c) => c.setValue(false).onChange((v) => {
			allDay = v;
			times.forEach((s) => s.settingEl.toggle(!v));
		}));
		times.push(new Setting(contentEl).setName(t("new.start")).addText((c) => {
			c.inputEl.type = "time";
			c.setValue(start).onChange((v) => (start = v));
		}));
		times.push(new Setting(contentEl).setName(t("new.end")).addText((c) => {
			c.inputEl.type = "time";
			c.setValue(end).onChange((v) => (end = v));
		}));
		new Setting(contentEl).setName(t("new.reminder")).addDropdown((c) => {
			REMINDERS.forEach((v) => c.addOption(v, reminderLabel(v)));
			c.setValue(reminder).onChange((v) => (reminder = v));
		});
		new Setting(contentEl).setName(t("new.description")).setDesc(t("new.description.desc")).addTextArea((c) => {
			c.inputEl.rows = 4;
			c.inputEl.addClass("agenda-link-wide");
			c.onChange((v) => (description = v));
		});
		new Setting(contentEl).addButton((b) => b.setButtonText(t("new.submit")).setCta().onClick(() => {
			if (!date) { new Notice(t("new.noDate")); return; }
			const summary = title.trim() || this.title;
			const reminders: NewEvent["reminders"] =
				reminder === "default" ? { useDefault: true }
				: reminder === "none" ? { useDefault: false, overrides: [] }
				: { useDefault: false, overrides: [{ method: "popup", minutes: Number(reminder) }] };
			const extra = { description: description.trim(), reminders };
			if (allDay) {
				const after = localDate(date);
				after.setDate(after.getDate() + 1);
				this.done({ summary, ...extra, start: { date }, end: { date: ymd(after) } });
			} else {
				const s = localDate(date, start);
				const e = localDate(date, end);
				if (!(e > s)) { new Notice(t("new.badTime")); return; }
				this.done({ summary, ...extra, start: { dateTime: s.toISOString() }, end: { dateTime: e.toISOString() } });
			}
			this.close();
		}));
	}

	onClose(): void { this.contentEl.empty(); }
}
