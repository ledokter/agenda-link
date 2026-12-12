import { Notice, Plugin, TFile } from "obsidian";
import { GoogleAccount } from "./google";
import { t } from "./i18n";
import { EventPicker, NewEvent, NewEventModal } from "./modals";
import { AgendaLinkSettingTab, DEFAULT_SETTINGS, Settings } from "./settings";

export default class AgendaLinkPlugin extends Plugin {
	settings!: Settings;
	private accounts = new Map<string, GoogleAccount>();

	async onload(): Promise<void> {
		await this.loadSettings();

		// Right-click in the file explorer and the "…" menu of an open note both fire "file-menu".
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
			if (!(file instanceof TFile) || file.extension !== "md") return;
			menu.addItem((item) => item
				.setTitle(t("menu.share"))
				.setIcon("calendar-plus")
				.onClick(() => void this.share(file)));
		}));

		this.addCommand({
			id: "add-link-to-event",
			name: t("command.share"),
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== "md") return false;
				if (!checking) void this.share(file);
				return true;
			},
		});

		this.addSettingTab(new AgendaLinkSettingTab(this.app, this));
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<Settings> | null);
		if (!this.settings.vaultName) this.settings.vaultName = this.app.vault.getName();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.accounts.clear();
	}

	account(email = this.settings.account): GoogleAccount | null {
		const refresh = this.settings.tokens[email];
		if (!email || !refresh) return null;
		let a = this.accounts.get(email);
		if (!a) {
			a = new GoogleAccount(this.settings, email, refresh);
			this.accounts.set(email, a);
		}
		return a;
	}

	noteLink(file: TFile): string {
		const path = file.path.replace(/\.md$/, "");
		if (this.settings.linkType === "direct") {
			return `obsidian://open?vault=${encodeURIComponent(this.settings.vaultName)}&file=${encodeURIComponent(path)}`;
		}
		// The vault and path are masked (base64url), so the note path is not readable in the event.
		// This is not encryption: anyone with the link can decode it.
		const bytes = new TextEncoder().encode(`${this.settings.vaultName}\n${path}`);
		const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
		return `${this.relayBase()}#n=${b64}`;
	}

	private relayBase(): string { return this.settings.relayUrl.replace(/#.*$/, ""); }

	// Readable link format used before 1.0.1, so events linked by an older version are recognised.
	private legacyLink(file: TFile): string {
		const v = encodeURIComponent(this.settings.vaultName);
		const f = encodeURIComponent(file.path.replace(/\.md$/, ""));
		return `${this.relayBase()}#v=${v}&f=${f}`;
	}

	private async share(file: TFile): Promise<void> {
		const account = this.account();
		if (!account) { new Notice(t("notice.noAccount")); return; }
		const loading = new Notice(t("notice.loading"), 0);
		try {
			const events = await account.upcoming(this.settings.calendar, this.settings.days);
			loading.hide();
			new EventPicker(this.app, events, this.settings.days, (choice) => {
				if (choice === "new") {
					new NewEventModal(this.app, file.basename, (ne) => void this.createEvent(account, file, ne)).open();
				} else {
					void this.addToEvent(account, file, choice.id);
				}
			}).open();
		} catch (e) {
			loading.hide();
			new Notice(t("notice.error", { error: (e as Error).message }), 10000);
		}
	}

	private descriptionBlock(file: TFile): string {
		return `${t("desc.line", { title: file.basename })}\n${this.noteLink(file)}`;
	}

	private async addToEvent(account: GoogleAccount, file: TFile, eventId: string): Promise<void> {
		try {
			const cal = this.settings.calendar;
			const ev = await account.getEvent(cal, eventId);
			const link = this.noteLink(file);
			const name = ev.summary || t("picker.untitled");
			const current = ev.description ?? "";
			if (current.includes(link) || current.includes(this.legacyLink(file))) {
				new Notice(t("notice.already", { event: name }));
				return;
			}
			const desc = ev.description ? `${ev.description}\n\n${this.descriptionBlock(file)}` : this.descriptionBlock(file);
			await account.patchDescription(cal, eventId, desc);
			new Notice(t("notice.added", { event: name }));
		} catch (e) {
			new Notice(t("notice.error", { error: (e as Error).message }), 10000);
		}
	}

	private async createEvent(account: GoogleAccount, file: TFile, ne: NewEvent): Promise<void> {
		try {
			const block = this.descriptionBlock(file);
			const description = ne.description ? `${ne.description}\n\n${block}` : block;
			const ev = await account.insert(this.settings.calendar, { ...ne, description });
			new Notice(t("notice.created", { event: ev.summary ?? ne.summary }));
		} catch (e) {
			new Notice(t("notice.error", { error: (e as Error).message }), 10000);
		}
	}
}
