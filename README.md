# Travel packlist

A packing checklist for trips that works on phones, tablets and computers. Tick items off as you pack, keep the list for next time, and (optionally) sync it across your devices through a private GitHub repository that you own.

**Open the app:** https://vabhex.github.io/travel-packlist/

Version 1.2.0, updated 11/12/2026.

## Features

- Tick boxes, grouped into categories, with a big packed count and progress bar.
- Add, rename and delete items and categories. Set a quantity, or star an item as essential.
- Mark an item **not needed** for this trip (the circle-with-a-line button on each item). It stays on the list, struck through, but drops out of the counts and the Still to pack panel. **Uncheck everything** clears these marks for the next trip.
- **Arrange** mode: drag the handles, use the arrow keys, or press the up and down buttons to reorder categories and the items within them.
- A **Still to pack** panel: a sidebar on large screens, and a bottom banner on phones that opens the remaining items.
- Search, All / To pack / Packed filters, Undo after deletes, collapsible categories.
- Trip name, departure date and countdown.
- Light and dark themes, keyboard friendly, screen-reader labels, and reduced motion when your device asks for it.
- Starts with a short generic list. Make it your own.

## Offline use

After the first visit the app works with no connection, for as long as you like: its files are kept on the device by a service worker, and your list is kept in the browser. With sync on, changes made offline are saved on the device and sent to GitHub when the connection returns; edits made on other devices meanwhile are merged item by item.

For best results install it: on iPad or iPhone, Safari > Share > **Add to Home Screen**; on Android, Chrome > menu > **Install app** (or **Add to Home screen**). Open it once while online after installing. Connecting sync for the first time needs a connection; after that you can unlock and edit offline.

## Privacy

- No accounts, no analytics, no ads, no third-party scripts or fonts.
- Without sync, your list stays in this browser only.
- With sync, the page talks only to `api.github.com`, using your own token, to read and write one file in your own private repository. Nothing else is sent anywhere.
- A strict Content Security Policy blocks the page from loading code or connecting anywhere else.

## Sync across devices

Sync stores your list as a JSON file in a **private** GitHub repository. Each device reads and writes that file with a fine-grained token, which you never type in the clear more than once: it is sealed inside an encrypted **access key**.

### 1. Make a private repository for your data

Create a new repository, set it to **Private**, for example `packlist-data`. It can be empty.

### 2. Make a fine-grained token that can only reach that repository

1. On GitHub, open your profile picture > **Settings** > **Developer settings** > **Personal access tokens** > **Fine-grained tokens** > **Generate new token**.
2. **Token name:** for example `Packlist sync`.
3. **Expiration:** 90 days is a good balance. You will make a new key when it expires.
4. **Resource owner:** the account or organisation that owns the data repository.
5. **Repository access:** **Only select repositories**, then pick the data repository only.
6. **Permissions** > **Repository permissions** > **Contents:** **Read and write**. Leave everything else as it is (Metadata read-only is added automatically).
7. **Generate token** and copy it. It starts with `github_pat_`.

Classic tokens (`ghp_…`) are refused by the app, because they can reach every repository you have.

### 3. Create your access key

1. Open the app and press **Not synced** at the top, then **Create an access key**.
2. Paste the token, type the repository as `owner/name`, and choose a profile name (for example `alex`). Your list is saved as `profiles/alex.json`.
3. Choose a passphrase of at least 12 characters. Four or more random words work well.
4. Press **Create key**. The app checks that the repository is private, then loads the profile, or creates it from the list on screen.
5. Copy the access key into your password manager, with the passphrase. You do not need to keep the raw token anywhere else.

### 4. Connect your other devices

Open the app, press **Not synced** > **I have an access key**, paste the key and type the passphrase. Tick **Stay unlocked on this device** only on your own devices.

On iPhone and iPad, add the app to your Home Screen first (Share > **Add to Home Screen**) and connect from there. Safari can clear a website's storage after about a week without visits, but Home Screen apps keep theirs.

### How sync behaves

- Changes save to GitHub a few seconds after you stop editing, and when you leave the page. Each save is one commit.
- The app checks for changes from other devices when you return to it and every minute while it is open.
- If two devices change the list at the same time, the newer change to each item wins, so ticks made on both devices are kept.
- Offline? Changes stay on the device and sync when the connection is back.

## Security design

| Piece | How it is protected |
|---|---|
| Access key | AES-GCM 256 encryption. The key is derived from your passphrase with PBKDF2-SHA256, 600,000 iterations, and a random salt. It holds the token, repository and profile path. |
| On a device | The access key is stored still encrypted. With **Stay unlocked**, the settings are re-encrypted with a random key that the browser keeps in IndexedDB and cannot export. The plain token is never written to storage. |
| Token | Fine-grained, one repository, Contents only, with an expiry date. Classic tokens are refused. |
| Data repository | The app refuses to sync if the repository is public. |
| Page | Strict Content Security Policy, no third-party code, no referrer, sync disabled when the page is embedded in another site. |

Limits worth knowing:

- Anyone with both your access key and your passphrase can read and change your list. Keep them in a password manager.
- Anyone who can use an unlocked device can sync from it. Use **Lock** or **Forget this device** in the Sync panel when that matters.
- GitHub Pages serves every project page of an account from the same address (`owner.github.io`), and browsers share storage per address. Only host code you trust under the same account.
- If a device is lost, delete the token on GitHub (Settings > Developer settings > Fine-grained tokens > Delete), then make a new token and access key.

## Changing the token or profile

When a token is about to expire, regenerate it on GitHub, then on one device open Sync > **Forget this device** > **Create an access key** with the same repository and profile name. Save the new key in your password manager, and on each other device use **Forget this device** then **I have an access key**.

## Several people

Give each person their own profile name. If they have their own GitHub account with access to the repository, they should make their own token. A token can read every file in the repository, so people who share a repository can see each other's lists.

## Data format

`profiles/<name>.json`:

```json
{
  "format": "travel-packlist",
  "version": 1,
  "updated": "2026-12-10T09:40:00.000Z",
  "trip": {"name": "Weekend away", "depart": "2027-01-15", "t": 0},
  "categories": [{"id": "c1", "name": "Clothing", "icon": "shirt", "o": 0, "t": 0}],
  "items": [{"id": "i1", "cat": "c1", "name": "Socks", "qty": 3, "star": false, "done": false, "skip": false, "o": 0, "t": 0}],
  "deleted": {}
}
```

`o` is the position (lower comes first), `skip` marks an item as not needed, and `t` is the time of the last change, in milliseconds. Files saved by version 1.0.0 have no `o` or `skip` and load in their saved order. `deleted` remembers removed items for a few months so other devices remove them too. Icons: `doc`, `shirt`, `shoe`, `run`, `bottle`, `aid`, `plug`, `plane`, `umbrella`, `home`, `cam`, `tag`.

## Run it locally

It is a static site with no build step. Serve the folder with any web server, for example `python -m http.server 8000`, then open `http://localhost:8000`. Sync needs `https` or `localhost`.

## Credits

Font: [Inter](https://github.com/rsms/inter), SIL Open Font License 1.1 (see `fonts/OFL.txt`).
