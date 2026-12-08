# Google Assistant (free route) for Home Assistant

Lets Google Home control Home Assistant without Nabu Casa. Google's servers call
Home Assistant over public HTTPS, so this exposes a deliberately narrow front
door on the mini PC.

## Files

- `nginx-ha-google-20012.conf`: nginx vhost on port 20012 with a path allowlist.
  Only the fulfillment, account-linking, and login-form paths are proxied to HA.
  Everything else returns 404, so the HA web UI and API are not reachable.
- `ha-configuration.snippet.yaml`: the `http:` and `google_assistant:` blocks
  for HA's `configuration.yaml`. Applied on the HA host, not from this repo.

## Topology

```
Internet -> Deco forward TCP 20012 -> mini PC 192.168.68.124:20012 (nginx)
         -> Home Assistant VM 192.168.68.113:8123
```

## Deploy

1. **Deco:** change the existing 20012 forward. Its internal IP must be
   `192.168.68.124` (the mini PC), not the HA VM. Before this change, the rule
   pointed straight at HA and bypassed the allowlist.
2. **Mini PC:** install the vhost and reload nginx.
   ```bash
   sudo cp jarvis-home/google-assistant/nginx-ha-google-20012.conf /etc/nginx/sites-available/ha-google.conf
   sudo ln -s /etc/nginx/sites-available/ha-google.conf /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. **HA host:** back up `configuration.yaml`, merge the snippet, place
   `google_service_account.json` in `/config`, and restart HA. Restarting causes
   brief downtime.
4. **Google** (done by you, with your Google account):
   1. **Cloud Console** (console.cloud.google.com): enable the **HomeGraph API**.
      Then APIs & Services → Credentials → Create credentials → Service account.
      Give it a name, grant the role **Service Account Token Creator**, then open
      the account → Keys → Add key → JSON. Save the file as
      `google_service_account.json` in HA's `/config` folder.
   2. **Google Home Developer Console** (console.home.google.com/projects): Create a
      project, note its Project ID, then Add a **Cloud-to-Cloud** integration.
      On the **Develop** tab:
      - OAuth Client ID: `https://oauth-redirect.googleusercontent.com/r/<PROJECT_ID>`
      - Client Secret: any string without special characters (HA ignores it)
      - Authorization URL: `https://kakischer.duckdns.org:20012/auth/authorize`
      - Token URL: `https://kakischer.duckdns.org:20012/auth/token`
      - Cloud fulfillment URL: `https://kakischer.duckdns.org:20012/api/google_assistant`
      - Scope: `email`
      - Leave "Have Google transmit Client ID and secret via HTTP basic auth" unchecked.
      Save. The project stays in Draft, which is fine for personal use.
   3. Put the same `<PROJECT_ID>` in `project_id` in the HA snippet.

## Test

- From a phone on mobile data (off home Wi-Fi):
  - `https://kakischer.duckdns.org:20012/` should return 404.
  - `https://kakischer.duckdns.org:20012/auth/authorize` should show the HA login page.
- Check the fulfillment path: `https://kakischer.duckdns.org:20012/api/google_assistant`
  should return **405 Method Not Allowed**, which means it is reachable.
- Link the account in the Google Home app: **Devices → + → Works with Google Home**,
  then pick **[test] <your action name>** and sign in to HA. Then say
  "Hey Google, sync my devices".
- If sync fails with 403, the HomeGraph API is not enabled. If it reports
  "Could not update the setting", the fulfillment URL is wrong or unreachable.

## Notes

- The fulfillment URL uses port 20012. Google may reject a non-443 port. If it
  does, forward external 443 to the mini PC instead and change the vhost's `listen`.
- The Let's Encrypt cert is the existing DuckDNS cert, renewed by certbot.
- The service account key is a secret. `.gitignore` excludes `*service_account*.json`.
  Never commit it or paste it into chat.
