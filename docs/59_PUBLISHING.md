# Publishing text and upload

Requirement (2026-11-06): every finished video and every short clip gets the text needed to publish it, an organised place on disk, and a quick way to YouTube.

## What is written

For a finished video: a YouTube **title** (at most 100 characters, with other ideas to pick from), a **description** (an intro plus **chapters**), **tags** (at most 15, 450 characters in all), and posts for **X** (280), **Reddit** (title and body), **LinkedIn** and **Discord**. For a short clip: the same without chapters, with the clip's own title, tags and posts.

- **Chapter timestamps never come from a model.** They are the starts of sentences in the transcript, grouped into sections: at least three, the first at 0:00, at least ten seconds apart (YouTube's rules). A model only words the titles; a wrong count is ignored and plain titles are used.
- **No connected provider:** the plain version is drafted from the transcript (title from the project or clip name, keywords as tags) and the dialog says so. **Connected API provider:** the first provider with a key words the text in the chosen tone (Casual, Professional or Funny). Claude is not used for this yet because a text-only Claude turn needs its own guarded run kind; this is stated openly rather than faked.
- Edits are kept as they are typed (saved after a short pause and before copying, showing the folder or uploading) and checked against the same limits before they are stored.

## Where it lives

`Videos\Urushi\<project>\{Video, Shorts, Publish, Thumbnails}`: exports go to `Video` and `Shorts`; `Publish` holds `youtube.md` and `youtube.json` for the video and `Shorts\<clip title>.md/.json` for each clip. The folder names are made safe for Windows, macOS and Linux. The dialogs for saving a file still let the person choose any place.

## Screens

**Publish** is a dialog (not a workflow step) reached from **Publish text** on the Done screen and from **Publish text** on each short clip in Clips. Tabs: **YouTube** (YouTube header, title with a live length count, title ideas, description, editable chapter titles, tags as removable chips, and a thumbnail card from the footage with the title and length over it) and **Posts** (X with a ring counter and a solid Copy button, Reddit with a title and a vote-arrow body, LinkedIn and Discord composers, each with its own mark and colours and its own Copy). Designed from generated previews: `docs/design/ui-previews/publish-brand-*.png`. Below: **Wording** with **Write again**, **Copy title and description**, **Show in folder** and **Upload to YouTube**.

## Upload

**Upload to YouTube** has two paths behind the same button.

- **Studio hand-off** (no set-up, always works): the title and description go on the clipboard, YouTube's upload page opens in the person's browser and the folder with the video is shown. No account is handled by the app.
- **Direct upload** (docs/research/PUBLISHING_APIS.md, `docs/guide/youtube-upload.md`): when the person has put their own Google desktop client in `userData/youtube/youtube.json`, the button signs in through the system browser (loopback redirect, PKCE, only the `youtube.upload` scope), then uploads the newest exported video (an MP4 first, then another format) or the clip's export through the resumable protocol, in chunks of 8 MiB, as **private** (or unlisted) with the saved title, description (chapters or `#shorts` included), tags, category and made-for-kids declaration, and sends `thumbnails/thumbnail.jpg` for a video. While it runs the button reads **Cancel upload** and the message line shows the percentage; a failed chunk is retried after asking the server what it holds, and a failure that outlasts the retries keeps the session so the next click continues it. Cancelling publishes nothing. A video is never public: `publishAt` (a time in the future, private until then) is the only way the main-process API accepts later publishing. Scheduling, unlisted and the other choices are request options validated in `assertYoutubeUploadRequest`; the dialog shows no controls for them yet (needs preview review).
- **Records:** `userData/publish/<project>/youtube-receipts.json` keeps the video id, address, privacy, publish time, file name and size and the SHA-256 of the uploaded file; an upload that stops half way keeps `youtube-upload-<id>.json` (file path, size, hash, session address) until it finishes or is cancelled. The **duplicate guard** refuses a second upload of the same file hash for the same video or clip unless the request says `allow_duplicate`.
- **Honesty about Google:** since 2026-11-02 Google's English documentation says uploads from unverified projects are no longer locked private; older copies and articles say they are. The app always sends the privacy it wants, reads `status.privacyStatus` from the finished upload and records what YouTube answered.
- The client file may hold `client_id`, an optional `client_secret` (Google issues one for desktop clients and does not treat it as confidential), and defaults `category_id`, `made_for_kids` and `privacy`. A `test` block can redirect the endpoints only when all of them are on this computer (loopback), which is how the tests use a stand-in server.

## Reddit

The app does not post to Reddit: Reddit requires its approval before a new app may use the API and no page shows that posting is permitted. Instead, `userData/publish/reddit-communities.json` (a list of `{ "name": "r/hoi4", "flair": "...", "title_prefix": "[Mod]", "note": "your own rules note" }`, at most twelve) is merged into the kit when the text is written: each community gets its own title (prefix applied, at most 300 characters), the shared body, its flair and note, saved in the kit (`posts.redditCommunities`) and written into `youtube.md` with a reminder to read the rules and the self-promotion limit and post by hand. Editing the Reddit title or body keeps every community's copy in step. The dialog does not show the per-community packages yet (needs preview review); the files do.

## Thumbnails

Not built in the app yet. The plan: a frame from the footage chosen with the editor's own frame reading, 1280x720 under 2 MB, saved in `Thumbnails`. Generated images are out of scope for now by the person's decision.

## Security and privacy

- Every `publish:*` channel checks the sender, requires the request's project to be the open one, and validates its shape in preload and again in main (`assertPublishRequest`, `assertPublishSaveRequest`, `assertPublishThumbnailRequest`). Ids are `[A-Za-z0-9_-]` only, so a stored draft can never leave `userData/publish/<project>/`.
- The renderer never supplies a path: folders come from the user's Videos folder and the project name made safe for every file system (`safeFolderName`); a thumbnail is accepted only as a JPEG (magic bytes checked) of at most 2 MB, written through a staged file and rename.
- The Studio hand-off opens one fixed address (`https://www.youtube.com/upload`) and puts text on the clipboard; no account, token or cookie is handled.
- **Direct upload:** four more channels (`publish:youtube-status`, `-upload`, `-cancel`, `-disconnect`) check the sender, the open project and their shape in preload and main (`assertYoutubeUploadRequest`, `assertYoutubeUploadView`). The window names a video or clip and optional choices; it never supplies a path, text, token or address. Main reads the saved kit, finds the exported file itself (export records and the clip library) and never returns a token or secret in a view. The sign-in address is opened only if it is `https`, or `http` on this computer. The refresh token goes through Electron `safeStorage` (`youtube/refresh-token.enc`, mode 600, staged and renamed); where the system has no secure store it is held in memory and the view says `remembered: false`. The loopback listener binds 127.0.0.1 on a random port, accepts only a request with the right `state`, and closes after one answer or five minutes. Endpoint overrides are honoured only when every endpoint is loopback, so a changed file cannot send tokens elsewhere. `publish:youtube-disconnect` revokes the token at Google and forgets it; its button is not in the dialog yet.
- Writing with a connected API provider sends the video's name and the start of its transcript (at most about 2,400 characters) plus the section texts to that provider, which the person chose and keyed in Settings. Without a provider nothing leaves the device. This is the only network use added.
- Edits are checked against the limits before they are stored, and the plain draft is never presented as written by a model (`writtenBy`).

## Tests

`tests/media/publish.test.ts` (limits, chapters, parsing, drafts), `tests/media/publisher.test.ts` (folders, drafting with and without a model, edits, Open YouTube, community packages), `tests/media/youtube-upload.test.ts` (sign-in with PKCE, private resumable upload with a failed chunk, a lost answer, an expired session, resume after failure, cancel, thumbnail, receipt, duplicate guard, scheduling choices, revoked token, memory-only token, refusals, config strictness) against `tests/media/support/mock-google.ts`, a loopback stand-in for Google's token and upload endpoints (nothing reaches Google), `tests/foundation/test_desktop_ipc.py` (the `publish:*` channels), and the native `short-clips.test.ts` and `export.test.ts` (dialog from a short and from the Done screen, files written, folder revealed). `tests/native/youtube-upload.test.ts` (packaged app, stand-in server, real export, thumbnail, failed chunk, receipt, duplicate guard) is written but has **not been run in the guest yet**; the coordinator paused guest work for disk space.
