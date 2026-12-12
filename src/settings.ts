import { App, Modal, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type AgendaLinkPlugin from "./main";
import { CalendarEntry, finishAuth, PendingAuth, startAuth } from "./google";
import { t } from "./i18n";

export const MAX_DAYS = 365;
const PENDING_MAX_AGE = 10 * 60 * 1000; // Google authorization codes are short-lived
export const DEFAULT_RELAY = "https://ledokter.github.io/agenda-link/";

export interface Settings {
	clientId: string;
	clientSecret: string;
	tokens: Record<string, string>; // account e-mail -> refresh token
	account: string;
	calendar: string;
	days: number;
	vaultName: string;
	linkType: "relay" | "direct";
	relayUrl: string;
	/** Sign-in in progress, kept so it survives the app being closed while the user is in the browser (phones). */
	pendingAuth?: PendingAuth & { created: number };
}

export const DEFAULT_SETTINGS: Settings = {
	clientId: "",
	clientSecret: "",
	tokens: {},
	account: "",
	calendar: "primary",
	days: 30,
	vaultName: "",
	linkType: "relay",
	relayUrl: DEFAULT_RELAY,
};

export class AgendaLinkSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: AgendaLinkPlugin) { super(app, plugin); }

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		new Setting(containerEl).setName(t("settings.google")).setDesc(t("settings.google.desc")).setHeading();

		new Setting(containerEl).setName(t("settings.clientId")).setDesc(t("settings.clientId.desc"))
			.addText((c) => c.setValue(s.clientId).onChange(async (v) => { s.clientId = v.trim(); await this.plugin.saveSettings(); }));

		new Setting(containerEl).setName(t("settings.clientSecret")).setDesc(t("settings.clientSecret.desc"))
			.addText((c) => {
				c.inputEl.type = "password";
				c.setValue(s.clientSecret).onChange(async (v) => { s.clientSecret = v.trim(); await this.plugin.saveSettings(); });
			});

		const emails = Object.keys(s.tokens).sort();
		const acc = new Setting(containerEl).setName(t("settings.accounts"));
		acc.addDropdown((d) => {
			d.addOption("", emails.length ? t("settings.accounts.choose") : t("settings.accounts.none"));
			emails.forEach((e) => d.addOption(e, e));
			d.setValue(s.account).onChange(async (v) => {
				s.account = v;
				s.calendar = "primary";
				await this.plugin.saveSettings();
				this.display();
			});
		});
		acc.addButton((b) => b.setButtonText(t("settings.connect")).onClick(() => {
			if (!s.clientId || !s.clientSecret) { new Notice(t("settings.needClient")); return; }
			new ConnectModal(this.app, this.plugin, () => this.display()).open();
		}));
		if (s.account) {
			acc.addExtraButton((b) => b.setIcon("trash").setTooltip(t("settings.disconnect")).onClick(() => void (async () => {
				delete s.tokens[s.account];
				s.account = "";
				s.calendar = "primary";
				await this.plugin.saveSettings();
				this.display();
			})()));
			const calSetting = new Setting(containerEl).setName(t("settings.calendar")).setDesc(t("settings.calendar.desc"));
			calSetting.addDropdown((d) => {
				d.addOption("primary", t("settings.calendar.primary"));
				d.setValue(s.calendar).onChange(async (v) => { s.calendar = v; await this.plugin.saveSettings(); });
				this.plugin.account()?.calendars()
					.then((cals: CalendarEntry[]) => {
						cals.filter((c) => !c.primary).forEach((c) => d.addOption(c.id, c.summary));
						d.setValue(s.calendar);
					})
					.catch((e: Error) => calSetting.setDesc(e.message));
			});
		}

		new Setting(containerEl).setName(t("settings.links")).setHeading();

		new Setting(containerEl).setName(t("settings.days")).setDesc(t("settings.days.desc", { max: MAX_DAYS }))
			.addText((c) => {
				c.inputEl.type = "number";
				c.setValue(String(s.days)).onChange(async (v) => {
					const n = parseInt(v, 10);
					if (!n || n < 1 || n > MAX_DAYS) { new Notice(t("settings.days.bad", { max: MAX_DAYS })); return; }
					s.days = n;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl).setName(t("settings.vault")).setDesc(t("settings.vault.desc"))
			.addText((c) => c.setValue(s.vaultName).onChange(async (v) => { s.vaultName = v.trim(); await this.plugin.saveSettings(); }));

		new Setting(containerEl).setName(t("settings.linkType")).setDesc(t("settings.linkType.desc"))
			.addDropdown((d) => d
				.addOption("relay", t("settings.linkType.relay"))
				.addOption("direct", t("settings.linkType.direct"))
				.setValue(s.linkType)
				.onChange(async (v) => { s.linkType = v as Settings["linkType"]; await this.plugin.saveSettings(); this.display(); }));

		if (s.linkType === "relay") {
			new Setting(containerEl).setName(t("settings.relay")).setDesc(t("settings.relay.desc"))
				.addText((c) => c.setPlaceholder(DEFAULT_RELAY).setValue(s.relayUrl)
					.onChange(async (v) => { s.relayUrl = v.trim() || DEFAULT_RELAY; await this.plugin.saveSettings(); }));
		}
	}
}

class ConnectModal extends Modal {
	private pending: PendingAuth | null = null;

	constructor(app: App, private plugin: AgendaLinkPlugin, private onDone: () => void) { super(app); }

	onOpen(): void {
		const { contentEl } = this;
		const s = this.plugin.settings;
		this.setTitle(t("connect.heading"));

		contentEl.createEl("p", { text: t("connect.step1") });
		// A real link rather than window.open() after an await: iOS only opens a page from a direct tap.
		const open = new Setting(contentEl);
		const link = open.controlEl.createEl("a", {
			text: t("connect.open"),
			cls: "agenda-link-button",
			attr: { target: "_blank", rel: "noopener" },
		});
		open.addButton((b) => b.setButtonText(t("connect.copy")).onClick(() => void (async () => {
			if (!this.pending) return;
			await navigator.clipboard.writeText(this.pending.url);
			new Notice(t("connect.copied"));
		})()));
		// Reuse a recent sign-in attempt: on a phone, Obsidian may be reloaded while the user is in the browser.
		const recent = s.pendingAuth && Date.now() - s.pendingAuth.created < PENDING_MAX_AGE ? s.pendingAuth : null;
		if (recent) {
			this.pending = recent;
			link.href = recent.url;
		} else {
			startAuth(s)
				.then(async (p) => {
					this.pending = p;
					link.href = p.url;
					s.pendingAuth = { ...p, created: Date.now() };
					await this.plugin.saveSettings();
				})
				.catch((e: Error) => new Notice(t("notice.error", { error: e.message }), 10000));
		}

		if (Platform.isMobile) contentEl.createEl("p", { text: t("connect.mobile"), cls: "setting-item-description" });
		contentEl.createEl("p", { text: t("connect.step2") });
		let field: HTMLTextAreaElement | null = null;
		// Main action first and full width: on a phone, pasting from the clipboard is the easy path.
		new Setting(contentEl).setClass("agenda-link-paste").addButton((b) => b
			.setButtonText(t("connect.pasteButton"))
			.setCta()
			.onClick(() => void (async () => {
				let text = "";
				try { text = await navigator.clipboard.readText(); } catch { /* clipboard access refused */ }
				if (!text.includes("code=")) { new Notice(t("connect.clipboardEmpty"), 8000); return; }
				if (field) field.value = text;
				await this.connect(text);
			})()));
		contentEl.createEl("p", { text: t("connect.orPaste"), cls: "setting-item-description" });
		new Setting(contentEl).addTextArea((c) => {
			c.setPlaceholder(t("connect.paste"));
			c.inputEl.rows = 3;
			c.inputEl.addClass("agenda-link-wide");
			field = c.inputEl;
		});
		new Setting(contentEl)
			.addButton((b) => b.setButtonText(t("connect.submit")).onClick(() => void this.connect(field?.value ?? "")));
	}

	private async connect(pasted: string): Promise<void> {
		const s = this.plugin.settings;
		if (!this.pending) { new Notice(t("connect.badState")); return; }
		try {
			const { email, refreshToken } = await finishAuth(s, this.pending, pasted);
			s.tokens[email] = refreshToken;
			s.account = email;
			s.calendar = "primary";
			delete s.pendingAuth;
			await this.plugin.saveSettings();
			new Notice(t("connect.done", { email }));
			this.close();
			this.onDone();
		} catch (e) {
			new Notice(t("notice.error", { error: (e as Error).message }), 10000);
		}
	}

	onClose(): void { this.contentEl.empty(); }
}
