# Upload to YouTube from the app

Without any set-up, **Upload to YouTube** in the Publish window copies the title and description, opens YouTube's upload page in your browser and shows the folder with your video. That always works and handles no account.

If you want the app to upload the exported file itself, give it your own Google client once. Urushi never sees your Google password: you sign in on Google's page in your normal browser, and Urushi keeps only a token that lets it upload videos (the `youtube.upload` permission, nothing wider). The video goes up as **private**, with the title, description and tags you saw in the Publish window, and you decide in YouTube Studio when to make it public.

## One-time set-up (about ten minutes)

1. Open the [Google Cloud console](https://console.cloud.google.com/) with the Google account that owns your YouTube channel and create a project (any name, for example "Urushi upload").
2. **APIs and services, Library:** search for **YouTube Data API v3** and enable it.
3. **Google Auth platform** (or **OAuth consent screen**): choose **External**, give the app a name and your email, and add your own Google account as a **test user**. Add the scope `.../auth/youtube.upload` if the console asks for scopes.
4. **Clients, Create client:** application type **Desktop app**. Copy the **client ID** (it ends in `.apps.googleusercontent.com`). Google also shows a **client secret** for desktop clients; Google's documentation treats it as not confidential for installed apps, and it is optional here.
5. In the app's data folder create a `youtube` folder and, inside it, a file named `youtube.json`:
   - Windows: `%APPDATA%\ai-video-editor\youtube\youtube.json`
   - Linux: `~/.config/ai-video-editor/youtube/youtube.json`

   An install that was made before the rename keeps its earlier data folder, so put the file next to the `project-store` folder you already have.

   ```json
   {
     "client_id": "1234567890-abc.apps.googleusercontent.com",
     "client_secret": "only if Google gave you one",
     "category_id": "28",
     "made_for_kids": false,
     "privacy": "private"
   }
   ```

   Only `client_id` is required. `category_id` is YouTube's numeric category (22 People and Blogs is the default, 28 Science and Technology, 20 Gaming, 27 Education). `made_for_kids` is the made-for-kids declaration YouTube requires, `false` unless the video is for children; it is your declaration, so check it. `privacy` may be `private` (default) or `unlisted`.
6. Export the video or clip first (Export step, or Export clip), write the text in Publish, then press **Upload to YouTube**. Your browser opens Google's sign-in page; choose Allow, then come back to Urushi.

## Good to know

- **Testing mode expires after 7 days.** While the consent screen's publishing status is Testing, Google ends the connection after seven days and the next upload asks you to sign in again. To avoid that for your own channel you can set the publishing status to **In production**: Google then shows an "unverified app" warning on sign-in (choose Advanced, then continue) and limits the app to 100 users, which is no limit for one owner. You do not need to submit the app for verification to use it on your own account.
- **Progress and Cancel.** While a video uploads, the button reads **Cancel upload** and the line above it shows the percentage. If your connection drops, the upload resumes from what YouTube already holds; if it still fails, press Upload again to continue where it stopped. Cancelling publishes nothing.
- **No second copy.** If the same exported file was already uploaded for the same video or clip, Urushi tells you where (the `https://youtu.be/...` address) instead of uploading it again. Export again after you change the video.
- **Thumbnail.** If you saved a thumbnail in the Publish window, it is sent after the upload. YouTube only accepts custom thumbnails from verified channels; if it declines, the video is still uploaded and the message says so.
- **Where the record is.** Each upload is written to `youtube-receipts.json` next to the project's saved text in the app's data (`publish/<project>/`): video id, address, privacy, file name and a hash of the file.
- **Limits.** YouTube allows 100 uploads a day per API project. Captions are not uploaded by the app (the permission would be much wider): the `.srt` saved next to your export can be added in YouTube Studio. If YouTube keeps a video private whatever was asked, the message says so.
- **Disconnecting.** Revoke Urushi any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). The token is kept with the system's secure store where there is one; where there is none (some Linux set-ups), it is kept only until you close the app.

Nothing is uploaded unless you press the button, and nothing is ever made public by the app.
