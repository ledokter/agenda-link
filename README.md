# Agenda Link

Put a clickable link to a note in a Google Calendar event, so the information you need is one tap away on your phone or computer.

![Agenda Link: right-click a note, create or pick a Google Calendar event, tap the link to open the note](./images/screenshot-en.png)

On mobile:

<p>
  <img src="https://raw.githubusercontent.com/ledokter/agenda-link/main/images/mobile-1-en.png" width="260" alt="Long-press a note, then Add link to a Google Calendar event">
  <img src="https://raw.githubusercontent.com/ledokter/agenda-link/main/images/mobile-2-en.png" width="260" alt="Agenda Link in Community plugins">
  <img src="https://raw.githubusercontent.com/ledokter/agenda-link/main/images/mobile-3-en.png" width="260" alt="Connect your Google account">
</p>

- Right-click a note in the file explorer, or open the **…** menu of a note, then choose **Add link to a Google Calendar event**.
- Pick one of your upcoming events, or create a new event.
- The event description gets a line with the note name and a link that opens the note in Obsidian.

The plugin works on desktop and mobile. The interface follows Obsidian's language (English and French).

**Self-hosting friendly:** the relay page can run on your own VPS, privately behind [Tailscale](https://tailscale.com), with a one-line install script. See [Host your own relay page](#host-your-own-relay-page).

## Why a relay page?

Google Calendar on iPhone, and many other apps, only make `https://` links clickable: an `obsidian://` link stays plain text. By default the plugin writes a web link to a small static page ([docs/index.html](docs/index.html), served by GitHub Pages) that immediately opens `obsidian://open?vault=…&file=…`.

What the relay page can and cannot learn:

- **The note path stays in your browser.** It is placed after the `#` of the link, and browsers never send this part to the server. GitHub only sees that someone opened the page (IP address and browser, as for any website), not which vault or note.
- **The path is masked in the event.** The link looks like `https://…/#n=b3JhY2xl…`, so people who can see the event do not read `Clients/Name/…` at a glance. This is not encryption: anyone with the link can decode it.
- **The page cannot send anything.** Its `Content-Security-Policy` forbids every network request (scripts, images, fonts, `fetch`, forms) and only allows the exact inline script and style of the file, identified by their SHA-256 hash. If the script were changed without updating the policy, the browser would refuse to run it. You can check this yourself in [docs/index.html](docs/index.html) and with `node scripts/relay-csp.mjs`, which recomputes the hashes.
- **The page stores nothing**: no cookies, no analytics, no server-side code.

### Host your own relay page

If you prefer not to depend on GitHub Pages, any static hosting works (your own server, a NAS, another host): the relay page is a single file, [docs/index.html](docs/index.html).

#### On a VPS or home server, with the install script (Debian/Ubuntu)

[scripts/install-relay.sh](scripts/install-relay.sh) installs nginx if needed, copies the page and creates an nginx site that serves only this page, with access logs turned off (visitor IP addresses are not recorded).

```bash
git clone https://github.com/ledokter/agenda-link.git
cd agenda-link
sudo ./scripts/install-relay.sh --tailscale
```

The script prints the address to paste in **Settings → Agenda Link → Relay page address**, for example `http://100.101.102.103:8166/`.

| Option | Use |
|---|---|
| `--tailscale` | Private hosting: listen only on the machine's Tailscale IP. Only devices on your tailnet can open the links; traffic is encrypted by Tailscale, so plain `http://` is fine. |
| `--listen IP` | Listen on a specific address (default: all addresses). |
| `--port N` | Port (default: 8166). Open it in your firewall if you are not using Tailscale. |
| `--domain NAME` | Domain name of the site. Then add HTTPS with `sudo certbot --nginx -d NAME`. |
| `--dir PATH` | Where to put the page (default: `/var/www/agenda-link`). |
| `--dry-run` | Show what would be done, change nothing. |
| `--uninstall` | Remove the page and its nginx site. |

Tips for Tailscale:

- Use the Tailscale **IP address**, not the MagicDNS name: Google Calendar on iPhone makes `http://100.x.y.z:port/` links clickable.
- On each phone or computer that opens links, keep Tailscale connected.
- With `--tailscale`, the script sets `net.ipv4.ip_nonlocal_bind = 1` so nginx can start at boot before Tailscale has brought up its address.

#### Manually

1. Put [docs/index.html](docs/index.html) on your server, for example at `https://example.com/agenda-link/`.
2. In **Settings → Agenda Link → Relay page address**, enter that address.

New links will use your page. Links already written in events keep the address they were created with.

You can also choose **Direct obsidian:// link** in the settings: no web page at all, but those links are only clickable on desktop.

## Setup (about 10 minutes, once)

Agenda Link talks directly to Google Calendar with **your own** Google Cloud credentials. No third-party server is involved.

1. Go to [console.cloud.google.com](https://console.cloud.google.com/) and create a project (any name).
2. **APIs & Services → Library**: enable **Google Calendar API**.
3. **Google Auth Platform → Branding**: fill in an app name and your e-mail.
4. **Google Auth Platform → Audience**: choose **External**, then **Publish app** (status **In production**). In "Testing" mode Google blocks access unless you add yourself as a test user, and access expires after 7 days.
5. **Google Auth Platform → Clients → Create client**: type **Desktop app**. Copy the **client ID** and the **client secret**.
6. In Obsidian: **Settings → Agenda Link**, paste the client ID and secret, then click **Connect an account**:
   - open the Google sign-in page and allow access. Google shows "Google hasn't verified this app": choose **Advanced**, then **Go to … (unsafe)**. The app is your own, created in step 1;
   - Google then redirects to an address starting with `http://127.0.0.1` that fails to load. This is expected: copy the whole address from the address bar and paste it into the plugin.
7. Choose the account and the calendar.

Connect from one device. If your vault is synced (Obsidian Sync, iCloud…), the connection is available on your other devices too.

### Same vault name everywhere

Links open a note by vault name and path. The vault must have the **same name on all your devices**, otherwise Obsidian opens the last note you viewed. The name used in links can be changed in the settings.

## Privacy and network use

- **Network**: the plugin only contacts Google (`accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`) to sign in, list your calendars and events, create events and edit event descriptions.
- **Account**: a Google account and a Google Cloud project of your own are required.
- **Permissions requested**: read your calendar list (`calendar.calendarlist.readonly`) and read/write events (`calendar.events`). The plugin only modifies the description of the event you choose, by appending a line.
- **Stored data**: the client ID, client secret and refresh token are stored in the plugin's `data.json`, inside your vault's `.obsidian` folder. Do not publish that folder. You can revoke access at any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- No telemetry, no analytics, no other server.

## Development

```bash
npm install
npm run dev     # watch mode
npm run build   # type-check and production build
```

Copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/agenda-link/`.

---

## En français

![Agenda Link : clic droit sur une note, création ou choix d'un événement Google Agenda, clic sur le lien pour ouvrir la note](./images/screenshot-fr.png)

Sur mobile :

<p>
  <img src="https://raw.githubusercontent.com/ledokter/agenda-link/main/images/mobile-1-fr.png" width="260" alt="Appui long sur une note, puis Ajouter le lien à un événement Google Agenda">
  <img src="https://raw.githubusercontent.com/ledokter/agenda-link/main/images/mobile-2-fr.png" width="260" alt="Agenda Link dans les plugins communautaires">
  <img src="https://raw.githubusercontent.com/ledokter/agenda-link/main/images/mobile-3-fr.png" width="260" alt="Relier votre compte Google">
</p>

Agenda Link ajoute à un événement Google Agenda un lien cliquable vers une note Obsidian. Clic droit sur une note (ou menu **…** de la note ouverte), **Ajouter le lien à un événement Google Agenda**, puis choix d'un événement à venir ou création d'un nouvel événement.

**Mise en place (une fois)** : créez un projet sur console.cloud.google.com, activez l'API Google Calendar, publiez l'application (**En production**, sinon l'accès est bloqué ou expire au bout de 7 jours), créez un ID client de type **Application de bureau**, puis collez l'ID et le code secret dans les réglages du plugin et cliquez sur **Relier un compte**. Après l'autorisation, Google affiche une erreur sur `http://127.0.0.1` : c'est normal, copiez l'adresse complète et collez-la dans le plugin.

**Important** : le coffre doit porter le même nom sur tous vos appareils.

**Confidentialité** : le plugin ne contacte que Google. Les identifiants et le jeton sont rangés dans `data.json`, dans le dossier `.obsidian` du coffre. Le lien passe par une page relais statique ; le chemin de la note se trouve après le `#` et n'est jamais envoyé au serveur. Il est masqué dans l'événement (ce n'est pas un chiffrement). La page n'a le droit de rien envoyer sur le réseau (règle `Content-Security-Policy`) et ne stocke rien.

**Héberger sa propre page relais** : déposez [docs/index.html](docs/index.html) sur n'importe quel hébergement (votre serveur, un NAS…) et indiquez son adresse dans **Réglages → Agenda Link → Adresse de la page relais**. Les liens déjà écrits gardent leur adresse d'origine.

**Sur un VPS, en privé avec Tailscale** : le script [scripts/install-relay.sh](scripts/install-relay.sh) installe nginx si besoin, copie la page et ne la sert que sur l'IP Tailscale de la machine, sans journal des visites :

```bash
git clone https://github.com/ledokter/agenda-link.git
cd agenda-link
sudo ./scripts/install-relay.sh --tailscale
```

Il affiche l'adresse à coller dans les réglages, par exemple `http://100.101.102.103:8166/`. Seuls vos appareils connectés à Tailscale peuvent ouvrir les liens. Utilisez l'adresse IP Tailscale et non le nom MagicDNS : Google Agenda sur iPhone rend cliquables les liens `http://100.x.y.z:port/`. Autres options : `--port`, `--listen`, `--domain` (puis HTTPS avec certbot), `--dry-run`, `--uninstall`.

## License

[MIT](LICENSE)
