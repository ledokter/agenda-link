import { App, FuzzySuggestModal, Modal, Notice, Setting, moment as obsidianMoment } from "obsidian";
import type { GEvent } from "./google";
import { t } from "./i18n";

// The moment type exported by Obsidian is not callable in TypeScript.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const moment = obsidianMoment as unknown as (input?: string, format?: string) => any;

export type Choice = GEvent | "new";

function label(e: GEvent): string {
	const start = e.start?.dateTime ?? e.start?.date ?? "";
	const d = moment(start);
	const when = e.start?.dateTime ? d.format("ddd D MMM HH:mm") : d.format("ddd D MMM");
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

export interface NewEvent { summary: string; start: { date?: string; dateTime?: string }; end: { date?: string; dateTime?: string } }

export class NewEventModal extends Modal {
	constructor(app: App, private title: string, private done: (e: NewEvent) => void) { super(app); }

	onOpen(): void {
		const { contentEl } = this;
		this.setTitle(t("new.heading"));
		let title = this.title;
		let date = moment().format("YYYY-MM-DD");
		let start = moment().add(1, "hour").startOf("hour").format("HH:mm");
		let end = moment().add(2, "hour").startOf("hour").format("HH:mm");
		let allDay = false;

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
		new Setting(contentEl).addButton((b) => b.setButtonText(t("new.submit")).setCta().onClick(() => {
			if (!date) { new Notice(t("new.noDate")); return; }
			const summary = title.trim() || this.title;
			if (allDay) {
				this.done({ summary, start: { date }, end: { date: moment(date).add(1, "day").format("YYYY-MM-DD") } });
			} else {
				const s = moment(`${date} ${start}`, "YYYY-MM-DD HH:mm");
				const e = moment(`${date} ${end}`, "YYYY-MM-DD HH:mm");
				if (!e.isAfter(s)) { new Notice(t("new.badTime")); return; }
				this.done({ summary, start: { dateTime: s.format() }, end: { dateTime: e.format() } });
			}
			this.close();
		}));
	}

	onClose(): void { this.contentEl.empty(); }
}
