# Privacy Policy for <APP NAME>

Fill in before you publish: `<APP NAME>` (the app name on your Google consent screen), `<YOUR NAME>`, `<YOUR EMAIL>`, `<DATE>`.
Then delete this paragraph and publish the page at a public address. Paste that address into
Google Auth Platform → Branding → Privacy policy link.

Last updated: <DATE>

<APP NAME> is a copy of Media Poster (https://github.com/sapir12/media-poster) run by <YOUR NAME>
on their own Windows PC. It posts photos and videos from folders on that PC to Instagram and YouTube
accounts that <YOUR NAME> owns or manages.

## YouTube API Services

<APP NAME> uses YouTube API Services. By using <APP NAME> you agree to the YouTube Terms of Service:
https://www.youtube.com/t/terms

Google Privacy Policy: https://policies.google.com/privacy (also http://www.google.com/policies/privacy)

## What data the app reads

- From your Google account, with your consent (scopes `youtube.upload` and `youtube.readonly`):
  your channel ID, channel title and uploads playlist; the titles and dates of your latest uploads
  (only to confirm that a post went through after a crash). The app uploads the videos you choose,
  with the title, description, tags and privacy setting you choose, and sets their thumbnails.
- From Instagram, with a token you create in your own Meta app: your Instagram user ID and username,
  your daily publishing limit, and the ID, caption, time and link of your latest posts (to confirm a post).
- The media files and texts you put in the app's folders.

## Where the data is kept

- Everything stays on the PC that runs the app: settings, the post database, and the access tokens
  (in a file readable only by your Windows user).
- There is no server of ours. The app sends data only to Google (YouTube) and Meta (Instagram),
  only to post the media you chose and to read the items listed above.
- To post to Instagram, the app makes each file reachable for Meta at a random one-time address
  through a Cloudflare tunnel for up to 2 hours (or until Meta has fetched it).
- No data is sold, shared with others, used for ads, or used to train AI models.
- No cookies are set except one login cookie for the app's own page on your PC.

## Google user data

<APP NAME>'s use and transfer to any other app of information received from Google APIs will adhere
to the Google API Services User Data Policy, including the Limited Use requirements:
https://developers.google.com/terms/api-services-user-data-policy

## How to remove access and data

- Remove the app's access to your Google account at any time:
  https://security.google.com/settings/security/permissions
- In the app: Accounts → Disconnect removes the saved token for that account.
- Uninstall Media Poster and answer yes to "delete settings and data" to delete all stored data.
- After you revoke access in Google, the app's next YouTube call fails and the app marks the
  connection invalid. Accounts → Disconnect then deletes the stored token, channel ID and title.
  Do this within 30 days of revoking.

## Contact

Questions about this policy: <YOUR NAME>, <YOUR EMAIL>
