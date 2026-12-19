# Running Lanka for a team

A team works together on hosted projects. Each person runs the desktop app: Lanka on their computer is theirs alone, with no accounts. A **host** (`lanka-host`, built from `apps/host-rs`) keeps the shared projects, accounts, members, invite links and files. One host can serve several **teams**: host → teams → projects, each project in exactly one team. A person has one account per host and can be in several teams, joining each through its own invite; nobody sees another team's people, projects, invites or files. Installing it: [INSTALL.md → A team host](INSTALL.md#a-team-host).

## Day one

1. Run the host behind an HTTPS proxy with a certificate everyone's computers trust, and make its first admin ([INSTALL.md](INSTALL.md#a-team-host)).
2. Your setup link and its password give your computer its account. Then publish a project from the app and invite people with an invite link and its password: joining makes their accounts. You can also add people on the host's admin page ([below](#the-hosts-admin)), which gives a setup link for each.
3. Optional: link a project's GitHub repository in its settings (**Link a repository…**; [Git board](GUIDE.md#git-board)). The steps for a token are below; your team's own Git host goes on **Settings → Git** (see [Your own Git host](#your-own-git-host)).
4. Each person can [connect Codex CLI or Claude Code](GUIDE.md#connect-ai-claude-code-and-codex-cli) on their computer. Private chats and pending suggestions stay off the host. Published changes and direct edits sync to the team.

## The host's admin

### Web dashboard

[Docker Compose](INSTALL.md#docker-compose-on-linux) enables the welcome page at `/` and the dashboard at `/admin/` on the same HTTPS address as your team host. On a source build, set `LANKA_HOST_WEB_ADMIN=1` and `LANKA_HOST_URL` to enable them. Keep port 3401 private.

On the server, run `docker compose exec lanka lanka-host admin-link` or, for a source build, `lanka-host admin-link`. Open the printed link within ten minutes or paste it into **Host admin**. Anyone who gets this link can administer the entire server. Keep it to yourself. Each new link replaces the previous link and signs out the previous operator. The session ends on sign-out, a host restart, 30 minutes without a dashboard request or eight hours from sign-in. Run the command again for another session.

On a new host, enter your name and first team. Save the **setup link and password** for your own desktop app. These connect a computer to your account. Neither an account nor a team role gives someone a dashboard session.

In **Settings**, choose a public server name and logo. The welcome page accepts access requests by default. Choose **Invite only** to close the form while you review any requests already waiting. In **Teams**, set a separate logo for each workspace if you want one. A square PNG, JPEG or WebP up to 5 MB works best. Members see the workspace logo, the server logo or the team's initials in that order.

#### Invite one person

1. Ask the person to open the server address and choose **Request access**. They enter a name, work email and optional message. In **Access requests**, choose **Review** or **Decline**. You can also use **Invite person** in **Overview** without waiting for a request.
2. Check the person's identity through a channel you already trust. Anyone can enter an email address. Email delivery alone does not establish identity.
3. Choose the team. To share a canvas immediately, include its project and select viewer or editor. A team invitation alone gives no project access.
4. Send the link yourself or select **Email the link** if the host has a mail relay. Give the one-time code separately, for example by phone. If the relay fails, the same link remains available to copy. To replace it, choose **Replace** and select email delivery again if wanted. Whoever has both can activate the account. The invitation expires after 72 hours. **Replace** issues a fresh pair and cancels the previous one. **Revoke** cancels a pending invitation.
5. The person opens the link in Lanka or pastes it under **Settings → Accounts → Join workspace**, checks the details and enters the code. If password enrollment is enabled, the person also sets a password in the app. Lanka creates the named account, registers the computer and grants membership together. For someone with an existing account, add that account to the team or project instead.

**Shared link** still lets you create a team or project invitation where the recipient supplies a name or uses an existing account. The defaults are one use and seven days. Send its link and password separately. Revoking a link stops future uses. Change existing membership under **Teams** or **Projects**.

**Refresh** updates the server status, connections, disk space, last backup and active invitations. The dashboard can run a backup. Restoring one requires stopping the host and using the local tools.

**Overview** and **Health** show the space available on the host’s data volume, including storage shared with other workloads. Lanka warns below 10% free, with the warning threshold bounded to 1–10 GB. Below 1 GB the warning becomes critical. Free space or extend the volume before another backup or large upload. If the disk reading is unavailable, check free space on the server directly. Check a separately mounted backup destination there too.

**Backups** shows the newest snapshot found, how many snapshots are saved, the retention limit and the next scheduled run in your browser’s time zone. The host schedules runs by its local clock. Set `LANKA_HOST_BACKUP_HOUR` to an hour from 0 to 23 to enable nightly backups. Recreate the service after changing Compose settings. The dashboard warns when the newest snapshot is over 36 hours old, files were missing when it was made, or the latest attempt failed. A failed attempt remains visible until another attempt or a host restart. Snapshot details come from saved backup records. Check free space and write permissions before retrying with **Back up now**. Keep an off-server copy, especially before replacing snapshots or upgrading.

In **Health → Host updates**, choose **Check for updates** to compare the host version with the latest public GitHub release. This sends a request from the host to GitHub without workspace data or credentials. If GitHub is unreachable, hosting continues normally. Follow the [Compose upgrade instructions](INSTALL.md) to back up and apply a release manually.

With the image file saved as `compose.yaml`, save a fresh backup off the server and set `LANKA_HOST_IMAGE` in `.env` to the new release image tag or digest. From the same Compose directory run `docker compose pull lanka` and then `docker compose up -d --wait`. Keep the same project name and any extra Compose files on both commands. If you kept the original filename, select it and any overlays with `COMPOSE_FILE` in `.env`. Sign back in and check **Health**.

#### Recovering an account

Verify the person independently. Under **People**, select the account. **Recovery link** adds a computer while keeping existing devices active. If the password pilot is enabled, **Reset password** is available for active accounts with a contact email. This includes earlier personal invitations. A reset link expires after 15 minutes. Creating another invalidates its predecessor. Send the link and code separately. When the person completes the reset in Lanka, all previous devices, sessions and device links are revoked. They can sign in to their other computers with their email and new password. Recovery and reset links are delivered manually.

### Local administration

Run `lanka-host admin` on the host's machine, with the same `LANKA_HOST_*` settings as the host. It serves the **admin page** on `http://127.0.0.1:3401` (`--port`, or `LANKA_HOST_ADMIN_PORT`), on this machine only, and prints a link that signs a browser in: it opens the link in this machine's browser when there is one (`--no-open` doesn't). The link works once; press Enter where `lanka-host admin` runs for a new one (it also signs every tab out, so a link someone else got to first stops there), and Ctrl-C to stop the page. It works whether the host runs or not: a running host answers on its admin socket (a Unix socket in the data folder that only your user can open, or a named pipe on Windows, plus a key in `admin.key` that changes at each start); a stopped host's data folder is opened for each change and let go of at once, so the host can start while the page is open.

For local administration from another computer, tunnel the port over SSH (`ssh -N -L 3401:127.0.0.1:3401 <the server>`) and open the link there. `lanka-host admin` prints this when it runs over SSH. The commands below need no browser at all.

The page answers only `127.0.0.1` and `localhost` at its own port, takes changes only from itself, keeps the sign-in in that browser tab, and loads nothing from anywhere else. Don't put it behind the team's proxy.

### Administration tools

- The **server operator** runs the server and the admin page and makes teams. A **team admin** manages one team's people, projects (as their owners) and invites, from the app. Project roles stay owner, editor and viewer; only a team's people can be in its projects.
- **First admin:** on a new host the page asks for your name and the first team's name (Team unless you say), then shows a setup link and its password (valid 3 days). Open the link on your computer, in Lanka, and type the password: your computer gets its account and its own key. Nobody on a host has a password.
- **Teams:** create, rename and remove teams (removal takes the team's projects, docs, files and invites with it, and needs the team's name typed); each team's people and team admins (add someone new or with an account, make or unmake team admin, take out), its projects, and its invite links: a team invite adds someone to the team only, a project invite to the team and the project.
- **People:** everyone with an account, their role, teams, computers and projects. **Add person** (a setup link and password, valid 3 days), a **Recovery link** (the same kind of link for an existing account: adds a new computer, for one lost or replaced), their **Computers** (revoke one: its key stops working and its sessions end at once), make host admin or user, suspend (their sessions end at once), unsuspend, remove. Pass setup and recovery links and their codes on separately. The last admin can't be suspended, removed or made a user.
- **Projects:** members and their roles (owner, editor, viewer; add or take off), invite links, delete (hidden from everyone), and under **Deleted**, restore or remove for good (docs, files, members and invites go; backups keep them).
- **Invite links:** with a role (editor or viewer), the days it works (7 unless said, up to 30) and how many people can use it (1 unless said, up to 100); revoke one. Each comes with its invite password, shown once; the host keeps only a slow hash of it. Ten wrong passwords within 15 minutes lock that link, and the address they came from, for 15 minutes. Project owners make them in the app too.
- **Backups** lists snapshots and offers **Back up now**. The local page also offers **Restore**. Restore needs the host stopped: stop it (Ctrl-C, or its service), restore from the page or `backup restore`, start it again. The data it replaced moves to `before-restore-<time>/` in the data folder. Backups omit pending personal invitations and password reset links. Restoring a backup also rolls account passwords and device registrations back to the snapshot. Review changes and repeat any later revocations or resets before reconnecting clients. Issue fresh ones as needed. Review restored accounts, devices and shared links for changes since the snapshot.
- **Health:** whether the host runs, uptime, open connections, docs, files and their size, free disk, the last backup.

**Subcommands, for scripts:** every action is also a command; `--json` prints the answer as data. `lanka-host help` lists them:

```
lanka-host admin-link                                # one-time web dashboard sign-in
lanka-host first-admin Ann [--team Team] [--hours 72]   # prints a setup link and its password
lanka-host teams list; teams create Bravo; teams rename Bravo "Bravo crew"
lanka-host teams remove Bravo --confirm Bravo
lanka-host teams members|projects|invites Bravo
lanka-host teams add Bravo Bea [--admin]; teams make-admin|make-member|remove-person Bravo Bea
lanka-host teams invite Bravo [--project <project> --role viewer] [--days 7] [--uses 1]
lanka-host teams revoke-invite Bravo <invite-id>
lanka-host status
lanka-host people list
lanka-host people add Bea [--team Bravo] [--admin] [--hours 72]
lanka-host people recover Bea [--hours 72]
lanka-host people devices Bea; people revoke-device Bea <device-id>
lanka-host people suspend|unsuspend|remove|make-admin|make-user Bea
lanka-host projects list [--team Bravo] [--deleted]
lanka-host projects members|delete|restore|purge <project>
lanka-host projects set-role <project> Bea editor
lanka-host projects remove-member <project> Bea
lanka-host invites create <project> --role viewer --days 7 --uses 5
lanka-host invites list <project>; invites revoke <project> <invite-id>
lanka-host backup run; backup list; backup restore <name or folder>
lanka-host health
```

A person is named by their name, or by their account id when two share a name (`people list` shows both); a team by its name or id. `projects set-role` puts someone in the project's team as it goes. Exit codes: 0 done, 1 refused or failed (the message says why), 2 a mistyped command.

**Keep safe:** only the host machine's user should be able to read the data folder: that is what keeps the admin socket yours. The database holds devices' public keys and only hashes of sessions and invite passwords, so a backup signs nobody in.

## On each computer

- **Settings → Backups**: the hour, how many to keep, snapshots between nights ([Trash and backups](GUIDE.md#trash-and-backups)). Save the key (`lanka.key` in the app's data folder) in your password manager. Backups don't hold it, and a restore on another computer needs it.
- Problems (a canvas that can't save, low disk, a failed backup) come as notifications.

| Problem | What to do |
|---|---|
| A canvas says "Couldn't load" | Fix its `canvas.json` in the app. |
| "Not saved yet" on a canvas | Often disk space. Edits stay in memory and retry. |
| A hosted project says it's offline | Edits stay on this computer and go up when the host answers again. Signed out: sign in again in Settings → Accounts. |
| Data is lost or damaged | Quit Lanka and put the newest good backup or snapshot back over the data folder ([Trash and backups](GUIDE.md#trash-and-backups)). A hosted project comes back from the host. |
| A restore says the backup "was made with another key" | Put the backup's key back as `lanka.key` first. Lost it? Without it Git tokens must be entered again. |
| "Copying … failed" on Backups | The share is unmounted, full or read-only. Mount it again; the next backup copies and clears the message. |
| A deleted canvas or note | **Deleted** at the bottom of the sidebar (canvases and projects), or the panel's **Changes** → ⋯ → **Recently deleted** (notes), for 30 days. |
| The Git board says "GitHub refused the token" (or another host's name) | The token expired or was deleted: **Git → Paste a new token**, or replace the host's token on **Settings → Git**. |

## If a local save fails

If a canvas says **Not saved yet**, restore write access and check free space. Wait for the warning to clear before requesting a fresh backup. A failed manual backup does not replace the last successful copy.

On quit, Lanka tries to keep outstanding edits in the local journal. If the journal also cannot be written, keep the app running while you correct the storage problem. It retries automatically. If startup reports a recovery conflict, preserve a copy of the complete data directory, including the journal and library, before changing anything. Keep any outside edits separately. Restore the affected canvas folder to its state at shutdown, restart, verify the recovered notes and reconcile outside edits before making another backup.

## A copy on another machine

Backups live on the computer's own disk. If that disk dies, so do they. Keep a copy elsewhere:

1. **Mount a folder** from a NAS or another computer (SMB, NFS, or a USB disk), e.g. at `/mnt/nas/lanka-copy`. Make it readable by you only: backups hold your settings and sealed tokens.
2. **Set `LANKA_BACKUP_COPY=/mnt/nas/lanka-copy`** in the engine's environment and restart it. **Settings → Backups** shows the folder; the next backup or snapshot copies there. **Back up now** to see it at once.

Each copy is checked there (the database opened and checked, the notes archive read through). Unchanged files are hard links between copies, as in the backups folder; on a share without hard links they are copies. The copies keep the same number of nights and snapshots as the originals. A failed copy shows on Backups and as a notification; the backup itself still counts.

The host's own backups go to `LANKA_HOST_BACKUPS`: point it at a mounted share the same way.

## A GitHub token for the Git board

A fine-grained personal access token, read-only, for one repository. Lanka keeps it encrypted and never shows it again.

1. In Lanka, open the project's settings → **Link a repository…** (or **Git** → **Paste a new token…** in the ▾ menu).
2. Type the repository as `owner/name`. Pick **Activity only** unless you want the full commit log.
3. Click **Make a token on GitHub**. Sign in to GitHub if asked.
4. On GitHub's page, check what Lanka filled in:
   - **Resource owner:** the user or organisation that owns the repository.
   - **Expiration:** 90 days (change it if you like; Lanka warns 14 days before the end).
   - **Repository access:** choose **Only select repositories**, then this repository.
   - **Permissions → Repositories:** Actions, Commit statuses, Issues and Pull requests set to **Read-only**. Metadata comes along by itself. Contents only for "Activity and commits".
5. Click **Generate token** and copy it (it starts with `github_pat_`).
6. Back in Lanka, paste it and click **Test and link**. Lanka lists what it can read; a missing permission is named on the Git page's footer.
7. If the repository belongs to an organisation that approves tokens, an owner there must approve it first. Until then GitHub treats it as "public data only".

Outside collaborators on an organisation's repository can't use fine-grained tokens (a GitHub rule). Ask a member of that organisation to link it.

## A write token for issues and branches

Optional. With it, you can open an issue or start a branch for an item straight from Lanka; without it you get the text to copy. It is a second token, apart from the read token above, so the board never reads with write rights.

1. In Lanka, open the project → **Git** → ▾ → **Allow issues and branches…**.
2. Pick **Issues and branches**, or **Issues only** to keep Contents out of it (branches then stay a line to copy).
3. Click **Make a token on GitHub**, and check what Lanka filled in:
   - **Repository access:** **Only select repositories**, then this repository.
   - **Permissions → Repositories:** **Issues: Read and write**, and for branches **Contents: Read and write**. Metadata comes along by itself. Nothing else.
   - **Expiration:** 90 days is fine.
4. Generate it, paste it in Lanka and click **Test and save**. Lanka checks it reaches the repository and keeps it encrypted.

Contents: write lets a token push code. Lanka only uses it to make a branch at the default branch's newest commit, but anyone holding the token could do more, so it stays sealed in the engine: never in a page, an agent's hands, a log or an export. If GitHub refuses a write for lack of a permission, the Git page's footer names it. Remove the token there, or delete it on GitHub, to end it.

## Your own Git host

No host is built in: GitHub, GitLab, Gitea and Forgejo are alike. A host appears on **Settings → Git** once someone links a repository on it, or you add it there ahead of time: GitHub (github.com, or an Enterprise Server by its own address), GitLab (gitlab.com, or your own self-hosted Community or Enterprise Edition), Gitea, Forgejo, or a GitHub Enterprise Server. Lanka reads and writes all of them (the board, chips, imports, issues and branches); plain Git hosts only keep a link. Each project then picks its host and repository on its **Git** page.

1. **Settings → Git → Add host** (the project's **Link a repository** dialog has the same kind and address fields). Pick the kind (GitHub and GitLab start with `https://github.com` and `https://gitlab.com`; Gitea, Forgejo and self-hosted ones need their own address), optionally a name you recognise (else Lanka names it), and its web address (`https://git.example.lan`, or with a path such as `https://example.lan/git`). HTTPS only.
2. Leave **API address** empty unless your host serves its API somewhere unusual; it must be on the same address. The usual ones are `/api/v4` (GitLab), `/api/v1` (Gitea, Forgejo) and `/api/v3` (GitHub Enterprise Server).
3. Optional: a **host-wide token**, read-only, from a bot user that can see only the repositories Lanka should read (GitLab: a personal access token with `read_api`; Gitea and Forgejo: `read:repository` and `read:issue`). Projects on that host can then link without pasting a token of their own. Lanka keeps it encrypted and never shows it again; per-project tokens stay the default.
4. In the host's **…** menu, **Check the certificate**. "Trusted" means Lanka can talk to it.
5. "Not trusted" usually means the host's certificate comes from your own certificate authority. Lanka trusts what the computer it runs on trusts: add that authority's certificate to the system's trust store (Keychain Access on a Mac, the Windows certificate store), then restart Lanka and check again. Lanka never turns certificate checks off.

Lanka refuses addresses on its own machine (`localhost`, `127.0.0.1`) and link-local ones such as `169.254.169.254`, also when a name resolves to them (only the test servers, with `LANKA_GIT_LOOPBACK=1`, may sit on this machine over plain http). Addresses on your LAN are fine. A host that projects still use can't be removed: unlink them first.

## Don'ts

- Don't keep the key with the backups or their copy on another machine: together they open every secret inside. Don't save it in the Lanka folder either.
- Don't open the live database file from another machine; use the app or a backup copy.
- Don't run two engines, or two hosts, on the same data folder at once.
- Don't sync a Lanka data folder with Dropbox or the like as well as a host: the two echo each other's edits.
